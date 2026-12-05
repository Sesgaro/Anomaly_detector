import 'dart:io';
import 'dart:typed_data';

const kBeamRate = 16000;
const kMinClipS = 2.0;   // clips más cortos (cortados por pérdidas) se descartan

String _stamp() {
  final n = DateTime.now();
  String two(int v) => v.toString().padLeft(2, '0');
  return '${n.year}${two(n.month)}${two(n.day)}_${two(n.hour)}${two(n.minute)}${two(n.second)}';
}

/// Parte el haz en clips WAV de `seconds` en `folder/etiqueta/`, con los mismos
/// nombres que el panel; corta el clip si falta un bloque.
class ClipRecorder {
  final String folder;
  final int limit;
  String? label, prefix;
  late String dir, path;
  RandomAccessFile? _wav;
  int n = 0, saved = 0, lost = 0, _k = 0;
  int? last;

  ClipRecorder(String label, double seconds, {required this.folder, String? prefix})
      : limit = (seconds * kBeamRate).round() {
    retag(label, prefix);
  }

  /// Cambia carpeta/nombre; el clip en curso termina aquí (si es corto se tira).
  void retag(String label, [String? prefix]) {
    prefix ??= label;
    if (label == this.label && prefix == this.prefix) return;
    if (this.label != null) _close();
    this.label = label;
    this.prefix = prefix;
    dir = '$folder/$label';
    Directory(dir).createSync(recursive: true);
  }

  void feed(int seq, Int16List samples) {
    final l = last;
    if (l != null && l - 8 <= seq && seq <= l) return;   // repetido o fuera de orden
    if (l != null && seq != l + 1) {
      if (seq > l) lost += seq - l - 1;                   // seq menor = la placa se reinició
      _close();                                           // hueco: este clip termina aquí
    }
    last = seq;
    if (_wav == null) {
      _k++;
      path = '$dir/${prefix}_${_stamp()}_${_k.toString().padLeft(4, '0')}_${seq.toString().padLeft(8, '0')}.wav';
      _wav = File(path).openSync(mode: FileMode.write)..writeFromSync(_header(0));
      n = 0;
    }
    _wav!.writeFromSync(samples.buffer.asUint8List(samples.offsetInBytes, samples.lengthInBytes));
    n += samples.length;
    if (n >= limit) _close();
  }

  static Uint8List _header(int samples) {
    final b = ByteData(44);
    void tag(int o, String s) {
      for (int i = 0; i < 4; i++) {
        b.setUint8(o + i, s.codeUnitAt(i));
      }
    }
    tag(0, 'RIFF');
    b.setUint32(4, 36 + 2 * samples, Endian.little);
    tag(8, 'WAVE');
    tag(12, 'fmt ');
    b.setUint32(16, 16, Endian.little);
    b.setUint16(20, 1, Endian.little);              // PCM
    b.setUint16(22, 1, Endian.little);              // mono
    b.setUint32(24, kBeamRate, Endian.little);
    b.setUint32(28, kBeamRate * 2, Endian.little);
    b.setUint16(32, 2, Endian.little);
    b.setUint16(34, 16, Endian.little);
    tag(36, 'data');
    b.setUint32(40, 2 * samples, Endian.little);
    return b.buffer.asUint8List();
  }

  void _close() {
    final w = _wav;
    if (w == null) return;
    w
      ..setPositionSync(0)
      ..writeFromSync(_header(n))
      ..closeSync();
    _wav = null;
    if (n < (kMinClipS * kBeamRate).clamp(0, limit)) {
      File(path).deleteSync();
    } else {
      saved++;
    }
  }

  /// La máquina está quieta: cierra el clip y no cuenta el hueco como pérdida.
  void pause() {
    _close();
    last = null;
  }

  void stop() => _close();
}

/// Reproduce el haz por la salida predeterminada (aplay). Los bloques perdidos se
/// rellenan con silencio; si el reproductor no consume, se tira audio.
class BeamPlayer {
  Process? _p;
  int? _last;
  int gain = 1;
  bool _flushing = false;
  final List<Uint8List> _queue = [];

  BeamPlayer._(this._p);

  static Future<BeamPlayer?> start() async {
    try {
      final p = await Process.start('aplay',
          ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', '$kBeamRate', '-c', '1', '--buffer-time=150000']);
      final pl = BeamPlayer._(p);
      p.exitCode.then((_) => pl._p = null);
      return pl;
    } on ProcessException {
      return null;
    }
  }

  void feed(int seq, Int16List samples) {
    if (_p == null) return;
    var gap = _last == null ? 0 : seq - _last! - 1;
    if (gap >= -9 && gap < 0) return;   // repetido o fuera de orden
    if (gap < 0) gap = 0;               // salto hacia atrás: la placa se reinició
    _last = seq;
    final out = Int16List((gap > 0 && gap <= 8 ? gap : 0) * samples.length + samples.length);
    final o = out.length - samples.length;
    for (int i = 0; i < samples.length; i++) {
      out[o + i] = (samples[i] * gain).clamp(-32768, 32767);
    }
    _write(out.buffer.asUint8List());
  }

  void _write(Uint8List d) {
    final p = _p;
    if (p == null) return;
    if (_flushing) {
      if (_queue.length < 8) _queue.add(d);   // ~0.25 s; si no, se tira
      return;
    }
    _flushing = true;
    p.stdin.add(d);
    p.stdin.flush().then((_) {
      _flushing = false;
      if (_queue.isNotEmpty) {
        final b = BytesBuilder(copy: false);
        _queue.forEach(b.add);
        _queue.clear();
        _write(b.takeBytes());
      }
    }, onError: (_) => _p = null);
  }

  void stop() {
    _p?.stdin.close().catchError((_) {});
    _p?.kill();
    _p = null;
  }
}
