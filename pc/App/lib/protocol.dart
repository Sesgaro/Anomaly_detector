import 'dart:math' as math;
import 'dart:typed_data';

class RaymodPorts {
  static const int status = 5005;
  static const int window = 5006;
  static const int beam = 5007;
  static const int log = 5008;
  static const int scope = 5009;
}

class RaymodConst {
  static const int syncByte = 0xA5;
  static const int msgStatus = 0x01;
  static const int statusPayloadLen = 20; // <BBhHH3hHI
  static const int beamMagic = 0x41594152;
  static const int beamSamples = 512;
  static const int beamSampleRate = 16000;
  static const int beamPacketLen = 8 + (2 * beamSamples); // 1032 bytes
  static const int windowMagic = 0x46594152;   // pc/anomaly/record.py
  static const int windowPacketLen = 44;       // <IIIBB2x6ff
  static const int scopeSamples = 1024;        // por micrófono, 48 kHz (firmware/include/eth.h)
  static const int scopeRate = 48000;

  static const int flagAudioOk = 1 << 2;
  static const int flagDoaValid = 1 << 3;
  static const int flagVibOk = 1 << 5;
  static const int flagCurrentOk = 1 << 6; // corriente del motor (ACS712)
  static const int flagBusOk = 1 << 7;     // voltaje del motor (sin sensor por ahora)
}

enum AlertLevel {
  normal('NORMAL'),
  advertencia('ADVERTENCIA'),
  anomalia('ANOMALIA'),
  falla('FALLA');

  final String label;
  const AlertLevel(this.label);

  static AlertLevel fromCode(int code) {
    if (code < 0 || code >= values.length) return AlertLevel.falla;
    return values[code];
  }
}

class StatusPacket {
  final AlertLevel level;
  final int rawFlags;
  final double? doaDeg;       // null = sin fuente
  final double? audioScore;   // null = sin dato
  final int? vibMg;           // null = sin dato
  final int? motorMa;         // c1: motor (ACS712)
  final int? ch2Ma;           // sin sensor (antes INA CH2): siempre null
  final int? ch3Ma;           // sin sensor (antes INA CH3): siempre null
  final int? busMv;           // voltaje del motor, con flagBusOk
  final double uptimeSec;

  const StatusPacket({
    required this.level,
    required this.rawFlags,
    required this.doaDeg,
    required this.audioScore,
    required this.vibMg,
    required this.motorMa,
    required this.ch2Ma,
    required this.ch3Ma,
    required this.busMv,
    required this.uptimeSec,
  });

  double? get busVolts => busMv == null ? null : busMv! / 1000.0;
}

class BeamPacket {
  final int seq;
  final Int16List samples;
  final double dbfs;

  const BeamPacket({
    required this.seq,
    required this.samples,
    required this.dbfs,
  });
}

/// CRC-16/CCITT-FALSE idéntico a dl_crc16() en firmware y panel.py
int crc16CcittFalse(Uint8List data, int start, int end) {
  int crc = 0xFFFF;
  for (int i = start; i < end; i++) {
    crc ^= data[i] << 8;
    for (int bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) != 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
      } else {
        crc = (crc << 1) & 0xFFFF;
      }
    }
  }
  return crc;
}

/// Decodifica una trama STATUS (UDP 5005). Devuelve null si falla sync o CRC.
StatusPacket? parseStatusPacket(Uint8List d) {
  if (d.length < 5 || d[0] != RaymodConst.syncByte || d[1] != RaymodConst.msgStatus) {
    return null;
  }
  final n = d[2];
  if (n != RaymodConst.statusPayloadLen || d.length < 5 + n) {
    return null;
  }

  final bd = ByteData.sublistView(d);
  final expectedCrc = bd.getUint16(3 + n, Endian.little);
  final computedCrc = crc16CcittFalse(d, 1, 3 + n);
  if (computedCrc != expectedCrc) {
    return null;
  }

  // Payload inicia en el offset 3: <BBhHH3hHI
  final level = bd.getUint8(3);
  final flags = bd.getUint8(4);
  final doaRaw = bd.getInt16(5, Endian.little);
  final audioRaw = bd.getUint16(7, Endian.little);
  final vibRaw = bd.getUint16(9, Endian.little);
  final c1 = bd.getInt16(11, Endian.little);
  final busMv = bd.getUint16(17, Endian.little);
  final upMs = bd.getUint32(19, Endian.little);

  final hasAudio = (flags & RaymodConst.flagAudioOk) != 0;
  final hasDoa = (flags & RaymodConst.flagDoaValid) != 0;
  final hasVib = (flags & RaymodConst.flagVibOk) != 0;
  final hasCurrent = (flags & RaymodConst.flagCurrentOk) != 0;
  final hasBus = (flags & RaymodConst.flagBusOk) != 0;

  return StatusPacket(
    level: AlertLevel.fromCode(level),
    rawFlags: flags,
    doaDeg: hasDoa ? doaRaw / 10.0 : null,
    audioScore: hasAudio ? audioRaw / 1000.0 : null,
    vibMg: hasVib ? vibRaw : null,
    motorMa: hasCurrent ? c1 : null,
    ch2Ma: null,
    ch3Ma: null,
    busMv: hasBus ? busMv : null,
    uptimeSec: upMs / 1000.0,
  );
}

/// Decodifica un paquete del haz filtrado (UDP 5007).
BeamPacket? parseBeamPacket(Uint8List d) {
  if (d.length != RaymodConst.beamPacketLen) return null;
  final bd = ByteData.sublistView(d);
  final magic = bd.getUint32(0, Endian.little);
  if (magic != RaymodConst.beamMagic) return null;

  final seq = bd.getUint32(4, Endian.little);
  final samples = Int16List(RaymodConst.beamSamples);

  double sumSq = 0.0;
  for (int i = 0; i < RaymodConst.beamSamples; i++) {
    final s = bd.getInt16(8 + (i * 2), Endian.little);
    samples[i] = s;
    sumSq += s * s;
  }

  final rms = math.sqrt(sumSq / RaymodConst.beamSamples) / 32768.0;
  final db = rms > 0 ? 20.0 * (math.log(rms) / math.ln10) : -120.0;

  return BeamPacket(seq: seq, samples: samples, dbfs: db);
}

/// Ventana del detector (UDP 5006): 6 variables, score del Isolation Forest y nivel.
class WindowPacket {
  static const names = ['ae', 'vib_rms', 'vib_crest', 'vib_kurt', 'i_mean', 'i_std'];
  final int seq;
  final int valid;            // bits: AE, vibración, corriente
  final List<double> features;
  final double score;         // < 0: sin modelo
  final int level;

  const WindowPacket(this.seq, this.valid, this.features, this.score, this.level);
}

WindowPacket? parseWindowPacket(Uint8List d) {
  if (d.length != RaymodConst.windowPacketLen) return null;
  final bd = ByteData.sublistView(d);
  if (bd.getUint32(0, Endian.little) != RaymodConst.windowMagic) return null;
  final f = [for (int i = 0; i < 7; i++) bd.getFloat32(16 + 4 * i, Endian.little)];
  return WindowPacket(bd.getUint32(4, Endian.little), d[12], f.sublist(0, 6), f[6], d[13]);
}

/// Junta los trozos de cada trama cruda (UDP 5009): 1024 muestras x 4 micrófonos.
/// Cabecera {"MICS", u32 bloque, u8 trozo, u8 trozos, u8 doa_valid, u8, f32 doa, f32 conf}.
class ScopeAssembler {
  static const hdr = 20;
  int? _block;
  final Map<int, Uint8List> _parts = {};
  List<Float32List>? frame;   // [mic][muestra], escala ±1

  /// true cuando se completa una trama nueva; una incompleta se tira.
  bool feed(Uint8List d) {
    if (d.length < hdr || d[0] != 0x4D || d[1] != 0x49 || d[2] != 0x43 || d[3] != 0x53) return false;
    final bd = ByteData.sublistView(d);
    final block = bd.getUint32(4, Endian.little), chunk = d[8], chunks = d[9];
    if (chunks == 0 || chunk >= chunks ||
        d.length - hdr != RaymodConst.scopeSamples * 16 ~/ chunks) {
      return false;
    }
    if (block != _block) {
      _block = block;
      _parts.clear();
    }
    _parts[chunk] = Uint8List.sublistView(d, hdr);
    if (_parts.length < chunks) return false;
    final all = BytesBuilder(copy: false);
    for (int i = 0; i < chunks; i++) {
      all.add(_parts[i]!);
    }
    final raw = ByteData.sublistView(all.takeBytes());
    final out = List.generate(4, (_) => Float32List(RaymodConst.scopeSamples));
    for (int n = 0; n < RaymodConst.scopeSamples; n++) {
      for (int m = 0; m < 4; m++) {
        // dato de 24 bits alineado a la izquierda en 32
        final v = (raw.getUint32((n * 4 + m) * 4, Endian.little) & 0xFFFFFF00).toSigned(32);
        out[m][n] = v / 2147483648.0;
      }
    }
    frame = out;
    _parts.clear();
    return true;
  }
}
