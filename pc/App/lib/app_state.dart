import 'dart:async';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/foundation.dart';
import 'audio.dart';
import 'maquina.dart';
import 'protocol.dart';
import 'telemetry.dart';

/// Lo que comparten las páginas: telemetría, motores (SKR Pico), grabación y audio.
class AppController extends ChangeNotifier {
  final telemetry = TelemetryController();
  final String? root = repoRoot();
  final bool hardware;
  late final Midi midi = Midi(hardware ? findMidi() : null, notifyListeners);
  late final Machine machine = Machine(midi);
  late final SongPlayer song = SongPlayer(midi);

  /// Notas tocadas con el teclado (cuentan como música para la etiqueta)
  final Set<int> keysDown = {};
  int octaveBase = 48;   // do 3

  List<String> songs = [];
  String? songPath;
  String songMsg = '';
  bool loopAll = false;
  Timer? _midiRetry;
  bool stopOnAnomaly = true;   // al pasar a ANOMALIA se detiene la SKR
  String stopMsg = '';
  AlertLevel? _lastLevel;

  ClipRecorder? rec;
  String recLabel = 'auto';    // auto (según fallas), normal, anomalia
  double recSeconds = 10;
  String recMsg = '';
  BeamPlayer? player;
  int gain = 1;

  String get songsDir => '$root/stepper_synth/canciones';
  String get dataDir => '$root/pc/model/data';

  /// hardware = false: sin la SKR Pico (pruebas)
  AppController({this.hardware = true}) {
    telemetry.beamListeners.add(_onBeam);
    song.addListener(_onSong);
    machine.addListener(notifyListeners);
    telemetry.latestStatus.addListener(_onStatus);
    // la SKR puede no estar al abrir (otro programa la tenía, se reinició): reintenta
    if (hardware) _midiRetry = Timer.periodic(const Duration(seconds: 2), (_) => midi.reopen(findMidi()));
    if (root != null) {
      songs = Directory(songsDir)
          .listSync()
          .map((e) => e.path)
          .where((p) => p.endsWith('.mid'))
          .toList()
        ..sort();
    }
    songPath = songs.isEmpty ? null : songs.first;
    songMsg = root == null
        ? 'No encuentro el repositorio (stepper_synth/canciones)'
        : songs.isEmpty
            ? 'No hay .mid en $songsDir'
            : '';
  }

  Future<void> start() => telemetry.start();

  /// Al entrar a ANOMALIA (flanco): para la canción, la impresora y las notas.
  void _onStatus() {
    final l = telemetry.latestStatus.value?.level;
    if (l == AlertLevel.anomalia && _lastLevel != AlertLevel.anomalia && stopOnAnomaly) stopMachine();
    _lastLevel = l;
  }

  void stopMachine() {
    loopAll = false;
    song.stop();
    if (machine.printing) machine.setPrinting(false);
    silence();
    final t = DateTime.now();
    stopMsg = 'SKR detenida por anomalía a las ${t.hour}:${t.minute.toString().padLeft(2, '0')}:${t.second.toString().padLeft(2, '0')}';
    notifyListeners();
  }

  void setStopOnAnomaly(bool on) {
    stopOnAnomaly = on;
    notifyListeners();
  }

  // ---------------------------------------------------------------- canciones

  bool loadSong([String? path]) {
    if (path != null) songPath = path;
    if (songPath == null) return false;
    try {
      song.load(songPath!);
      songMsg = '';
      return true;
    } on Exception catch (e) {
      song.ev = [];
      songMsg = 'No pude leer el MIDI: $e';
      notifyListeners();
      return false;
    }
  }

  void playPause() {
    if (song.ev.isEmpty && !loadSong()) return;
    if (machine.printing) machine.setPrinting(false);   // una cosa a la vez
    song.toggle();
  }

  void setLoop(bool on) {
    loopAll = on;
    notifyListeners();
  }

  void setPrinting(bool on) {
    if (on) song.stop();
    machine.setPrinting(on);
  }

  void _onSong() {
    if (loopAll && song.finished && songs.isNotEmpty) {   // siguiente canción
      song.finished = false;
      final i = (songs.indexOf(songPath ?? '') + 1) % songs.length;
      if (loadSong(songs[i])) song.toggle();
    }
    notifyListeners();
  }

  // ---------------------------------------------------------------- teclado

  void setNote(int semi, bool on) {
    final n = octaveBase + semi;
    if (on == keysDown.contains(n)) return;
    on ? keysDown.add(n) : keysDown.remove(n);
    midi.note(n, on);
    notifyListeners();
  }

  void shiftOctave(int d) {
    for (final n in keysDown) {
      midi.note(n, false);
    }
    keysDown.clear();
    octaveBase = (octaveBase + 12 * d).clamp(24, 84);
    notifyListeners();
  }

  void silence() {
    midi.allOff();
    shiftOctave(0);
  }

  // ---------------------------------------------------------------- haz: grabar y escuchar

  void _onBeam(int seq, Int16List s) {
    final r = rec;
    if (r != null) {
      final want = recLabel == 'auto'
          ? clipLabel(machine, song.playing || keysDown.isNotEmpty)
          : (recLabel, recLabel);
      if (want == null) {
        r.pause();
      } else {
        r.retag(want.$1, want.$2);
        r.feed(seq, s);
      }
    }
    player?.feed(seq, s);
  }

  void setRecOptions({String? label, double? seconds}) {
    recLabel = label ?? recLabel;
    recSeconds = seconds ?? recSeconds;
    notifyListeners();
  }

  void toggleRec() {
    final r = rec;
    if (r != null) {
      r.stop();
      rec = null;
      recMsg = '${r.saved} clips en ${r.dir} (${r.lost} bloques perdidos)';
    } else if (root != null) {
      rec = ClipRecorder(recLabel == 'auto' ? 'normal' : recLabel, recSeconds, folder: dataDir);
    }
    notifyListeners();
  }

  Future<void> setListening(bool on) async {
    player?.stop();
    player = null;
    if (on) {
      player = await BeamPlayer.start();
      player?.gain = gain;
      if (player == null) recMsg = 'No pude abrir aplay';
    }
    notifyListeners();
  }

  void setGain(int g) {
    gain = g;
    player?.gain = g;
    notifyListeners();
  }

  @override
  void dispose() {
    // solo deshace lo que hizo la app: otro programa puede estar usando la SKR
    if (song.playing) song.stop();
    if (machine.printing) machine.setPrinting(false);
    if (keysDown.isNotEmpty) silence();
    rec?.stop();
    player?.stop();
    midi.close();
    _midiRetry?.cancel();
    telemetry.dispose();
    super.dispose();
  }
}

/// Refresco periódico (para textos que cambian solos: tiempo de canción, clip actual)
class Ticker extends ChangeNotifier {
  late final Timer _t = Timer.periodic(const Duration(milliseconds: 200), (_) => notifyListeners());

  Ticker() {
    _t;
  }

  @override
  void dispose() {
    _t.cancel();
    super.dispose();
  }
}
