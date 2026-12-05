import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';

/// Raíz del repositorio (tiene stepper_synth/canciones), buscando hacia arriba
/// desde el directorio actual y desde el ejecutable.
String? repoRoot() {
  for (final start in [Directory.current.path, File(Platform.resolvedExecutable).parent.path]) {
    var d = Directory(start).absolute;
    while (true) {
      if (Directory('${d.path}/stepper_synth/canciones').existsSync()) return d.path;
      if (d.parent.path == d.path) break;
      d = d.parent;
    }
  }
  return null;
}

// ------------------------------------------------------------------ MIDI

/// Dispositivo MIDI crudo de la SKR Pico (/dev/snd/midiCxD0) o null.
String? findMidi() {
  try {
    final cards = File('/proc/asound/cards').readAsStringSync();
    final m = RegExp(r'^\s*(\d+) \[.*\]: .*Stepper Synth', multiLine: true).firstMatch(cards);
    if (m == null) return null;
    final devs = Directory('/dev/snd')
        .listSync()
        .map((e) => e.path)
        .where((p) => p.startsWith('/dev/snd/midiC${m.group(1)}D'))
        .toList()
      ..sort();
    return devs.isEmpty ? null : devs.first;
  } on FileSystemException {
    return null;
  }
}

class Midi {
  String? path;
  RandomAccessFile? _f;
  bool waiting = false;    // otro programa tiene abierto el dispositivo
  final void Function()? onReady;
  Future<void> opened = Future.value();

  Midi([this.path, this.onReady]) {
    _open();
  }

  /// Vuelve a buscar y abrir la SKR (desconectada, ocupada o reiniciada).
  void reopen(String? p) {
    if (ok || waiting || p == null) return;
    path = p;
    _open();
  }

  void _open() {
    if (path == null) return;
    // Se abre fuera del hilo de la interfaz: con el dispositivo ocupado (p. ej.
    // recopilar.py) open() se queda esperando hasta que se libere.
    waiting = true;
    // writeOnly: el modo append hace seek y en el rawmidi falla (ESPIPE)
    opened = File(path!).open(mode: FileMode.writeOnly).then((f) {
      _f = f;
      waiting = false;
      onReady?.call();
    }, onError: (_) {
      waiting = false;
      onReady?.call();
    });
  }

  bool get ok => _f != null;

  void send(List<int> b) {
    try {
      _f?.writeFromSync(b);
    } on FileSystemException {
      _f = null;                 // se desconectó la placa
    }
  }

  void note(int n, bool on) => send([on ? 0x90 : 0x80, n, on ? 100 : 0]);
  void allOff() => send([0xB0, 123, 0]);
  void close() => _f?.closeSync();
}

int _vlq(Uint8List d, List<int> p) {
  int v = 0;
  while (true) {
    final b = d[p[0]++];
    v = (v << 7) | (b & 0x7F);
    if (b < 0x80) return v;
  }
}

/// [(segundo, nota, encendida)] de un MIDI con su mapa de tempos, como
/// midi_events() del panel (reducir.read: canal 10 = batería, se ignora).
List<(double, int, bool)> midiEvents(Uint8List d) {
  if (d.length < 14 || String.fromCharCodes(d.sublist(0, 4)) != 'MThd') {
    throw const FormatException('no es un archivo MIDI');
  }
  final bd = ByteData.sublistView(d);
  final div = bd.getUint16(12);
  if (div & 0x8000 != 0) throw const FormatException('MIDI con tiempo SMPTE: no soportado');
  final notes = <(int, int, bool)>[], tempos = <(int, int)>[];
  int pos = 14;
  while (pos + 8 <= d.length) {
    final tag = String.fromCharCodes(d.sublist(pos, pos + 4));
    final ln = bd.getUint32(pos + 4);
    final t = Uint8List.sublistView(d, pos + 8, (pos + 8 + ln).clamp(0, d.length));
    pos += 8 + ln;
    if (tag != 'MTrk') continue;
    final p = [0];
    int tick = 0, run = 0;
    while (p[0] < t.length) {
      tick += _vlq(t, p);
      final st = t[p[0]];
      if (st == 0xFF) {
        final typ = t[p[0] + 1];
        p[0] += 2;
        final n = _vlq(t, p);
        if (typ == 0x51) tempos.add((tick, (t[p[0]] << 16) | (t[p[0] + 1] << 8) | t[p[0] + 2]));
        p[0] += n;
        continue;
      }
      if (st == 0xF0 || st == 0xF7) {
        p[0]++;
        p[0] += _vlq(t, p);
        continue;
      }
      if (st & 0x80 != 0) {
        run = st;
        p[0]++;
      }
      final n = (run & 0xF0) == 0xC0 || (run & 0xF0) == 0xD0 ? 1 : 2;
      final a = t.sublist(p[0], p[0] + n);
      p[0] += n;
      if (((run & 0xF0) == 0x80 || (run & 0xF0) == 0x90) && (run & 0x0F) != 9) {
        notes.add((tick, a[0], (run & 0xF0) == 0x90 && a[1] > 0));
      }
    }
  }
  tempos.sort((a, b) => a.$1 != b.$1 ? a.$1 - b.$1 : a.$2 - b.$2);
  // en el mismo tick, los apagados primero
  notes.sort((a, b) => a.$1 != b.$1 ? a.$1 - b.$1 : (a.$3 ? 1 : 0) - (b.$3 ? 1 : 0));
  final out = <(double, int, bool)>[];
  int ti = 0, last = 0, us = 500000;
  double sec = 0;
  for (final (tick, k, on) in notes) {
    while (ti < tempos.length && tempos[ti].$1 <= tick) {
      sec += (tempos[ti].$1 - last) * us / div / 1e6;
      (last, us) = tempos[ti];
      ti++;
    }
    out.add((sec + (tick - last) * us / div / 1e6, k, on));
  }
  return out;
}

/// Toca un MIDI por la SKR Pico; pausa y sigue donde se quedó.
class SongPlayer extends ChangeNotifier {
  final Midi midi;
  List<(double, int, bool)> ev = [];
  int i = 0;
  double t = 0;
  Set<int> held = {};
  bool playing = false, finished = false;
  int _gen = 0;

  SongPlayer(this.midi);

  double get length => ev.isEmpty ? 0 : ev.last.$1;

  void load(String path) {
    stop();
    ev = midiEvents(File(path).readAsBytesSync());
    notifyListeners();
  }

  void toggle() {
    if (playing) {
      _gen++;
      playing = false;
      midi.allOff();
      notifyListeners();
    } else if (ev.isNotEmpty) {
      finished = false;
      _run(++_gen);
    }
  }

  Future<void> _run(int g) async {
    playing = true;
    notifyListeners();
    for (final k in held) {
      midi.note(k, true);     // las que sonaban al pausar
    }
    final t0 = t, sw = Stopwatch()..start();
    while (i < ev.length) {
      final (sec, k, on) = ev[i];
      final d = sec - (t0 + sw.elapsedMicroseconds / 1e6);
      if (d > 0) await Future.delayed(Duration(microseconds: (d * 1e6).round()));
      if (g != _gen) return;
      midi.note(k, on);
      on ? held.add(k) : held.remove(k);
      i++;
      t = sec;
    }
    i = 0;                    // terminó: la próxima vez empieza de nuevo
    t = 0;
    playing = false;
    finished = true;
    notifyListeners();
  }

  void stop() {
    _gen++;
    playing = false;
    midi.allOff();
    i = 0;
    t = 0;
    held = {};
    notifyListeners();
  }
}

// ------------------------------------------------------------------ máquina

/// Fallas de stepper_synth (CC en el canal 16): (nombre, CC del motor X, pista del valor)
const faults = [
  ('diente roto', 20, 'salta 1 paso de cada N (2 = grave)'),
  ('patinado', 24, 'baja la corriente (127 = 10 %)'),
  ('desafinado', 28, '+valor × 0.1 %'),
  ('paso irregular', 32, 'periodo aleatorio (127 = ±30 %)'),
  ('stealthChop', 36, 'modo silencioso del driver'),
];
const motors = 'XYZE';

/// Modo y fallas de la SKR Pico; recuerda lo activo para etiquetar las grabaciones.
class Machine extends ChangeNotifier {
  final Midi midi;
  final Map<(String, String), int> active = {};
  final Map<(int, int), int> values = {};   // lo que muestra cada control
  bool printing = false;

  Machine(this.midi);

  void fault(int kind, int motor, int v) {
    midi.send([0xBF, faults[kind].$2 + motor, v]);
    values[(kind, motor)] = v;
    final key = (motors[motor], faults[kind].$1);
    // como fault_cc() del firmware
    final on = kind == 4 ? v >= 64 : kind == 0 ? v >= 2 : v > 0;
    on ? active[key] = v : active.remove(key);
    notifyListeners();
  }

  void clear() {
    midi.send([0xBF, 121, 0]);
    active.clear();
    values.clear();
    notifyListeners();
  }

  void setPrinting(bool on) {
    midi.send([0xBF, 40, on ? 127 : 0]);
    printing = on;
    notifyListeners();
  }

  /// '' sin fallas; si no, p. ej. 'X-diente_roto-50+Y-patinado-90'
  String tag() {
    final keys = active.keys.toList()
      ..sort((a, b) => a.$1 != b.$1 ? a.$1.compareTo(b.$1) : a.$2.compareTo(b.$2));
    return keys.map((k) => '${k.$1}-${k.$2.replaceAll(' ', '_')}-${active[k]}').join('+');
  }
}

/// (carpeta, prefijo) del clip según lo que hace la máquina; null = quieta, no se graba.
(String, String)? clipLabel(Machine m, bool music) {
  final mode = m.printing ? 'impresora' : music ? 'musica' : null;
  if (mode == null) return null;
  final t = m.tag();
  return t.isEmpty ? ('normal', mode) : ('anomalia', '${mode}_$t');
}
