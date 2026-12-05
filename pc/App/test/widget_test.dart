import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:material_ui/material_ui.dart' show EditableText, Size, SizedBox;
import 'package:rai_mod_app/audio.dart';
import 'package:rai_mod_app/dsp.dart';
import 'package:rai_mod_app/main.dart';
import 'package:rai_mod_app/maquina.dart';
import 'package:rai_mod_app/protocol.dart';

/// MIDI de prueba: negra = 0.5 s y luego tempo doble (igual que el self-test del panel)
Uint8List testMidi() {
  final trk = <int>[
    0x00, 0xFF, 0x51, 0x03, 0x07, 0xA1, 0x20, // tempo 500000
    0x00, 0x90, 60, 100,
    0x83, 0x60, 0x80, 60, 0, // 480
    0x83, 0x60, 0xFF, 0x51, 0x03, 0x03, 0xD0, 0x90, // 960: tempo 250000
    0x00, 0x90, 62, 100,
    0x83, 0x60, 0x80, 62, 0,
    0x00, 0x99, 36, 100, // batería (canal 10): se ignora
    0x00, 0xFF, 0x2F, 0x00,
  ];
  final b = BytesBuilder()
    ..add('MThd'.codeUnits)
    ..add([0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xE0])
    ..add('MTrk'.codeUnits)
    ..add([0, 0, 0, trk.length])
    ..add(trk);
  return b.toBytes();
}

void main() {
  testWidgets('La app arranca y cambia de página', (t) async {
    t.view.physicalSize = const Size(1280, 720);   // tamaño de la ventana en Linux
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const RaymodApp(startUdp: false));
    expect(find.text('RAY-MOD'), findsOneWidget);
    expect(find.text('Sin enlace'), findsOneWidget);
    await t.tap(find.byTooltip('Gráficas y detector'));
    await t.pump();
    expect(find.text('Detector (IF)'), findsOneWidget);
    await t.tap(find.byTooltip('Canciones, impresora, fallas y teclado'));
    await t.pump();
    expect(find.text('Modo impresora 3D'), findsOneWidget);
    await t.tap(find.byTooltip('Micrófonos: escuchar, grabar y FFT'));
    await t.pump();
    expect(find.text('Escuchar el haz'), findsOneWidget);
    await t.pumpWidget(const SizedBox());   // cierra los temporizadores
  });

  testWidgets('La búsqueda de canciones acepta texto y filtra', (t) async {
    t.view.physicalSize = const Size(1280, 720);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const RaymodApp(startUdp: false));
    await t.tap(find.byTooltip('Canciones, impresora, fallas y teclado'));
    await t.pump();
    await t.tap(find.byType(EditableText).first);
    await t.pump();
    await t.sendKeyEvent(LogicalKeyboardKey.keyA);   // 'A' es tecla del piano: no debe comérsela
    await t.enterText(find.byType(EditableText).first, 'Pou');
    await t.pump(const Duration(milliseconds: 500));   // varios ticks de 200 ms
    expect(find.text('Jet Pou'), findsWidgets);
    expect(find.text('Portal 2 - Turret Opera'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  test('MIDI: eventos con mapa de tempos', () {
    expect(midiEvents(testMidi()), [(0.0, 60, true), (0.5, 60, false), (1.0, 62, true), (1.25, 62, false)]);
  });

  test('Máquina: CC del canal 16 y etiqueta de los clips', () async {
    final f = File('${Directory.systemTemp.createTempSync().path}/midi')..createSync();
    final midi = Midi(f.path);
    await midi.opened;
    final m = Machine(midi);
    expect(clipLabel(m, false), isNull);
    expect(clipLabel(m, true), ('normal', 'musica'));
    m.fault(0, 0, 50);
    m.fault(1, 1, 90);
    m.fault(0, 2, 1);   // diente 1: inactiva
    m.fault(4, 3, 30);  // stealthChop < 64: inactiva
    expect(m.tag(), 'X-diente_roto-50+Y-patinado-90');
    m.setPrinting(true);
    expect(clipLabel(m, false), ('anomalia', 'impresora_X-diente_roto-50+Y-patinado-90'));
    expect(f.readAsBytesSync(),
        [0xBF, 20, 50, 0xBF, 25, 90, 0xBF, 22, 1, 0xBF, 39, 30, 0xBF, 40, 127]);
  });

  test('Grabador: corta en huecos, tira los cortos y no cuenta reinicios', () {
    final d = Directory.systemTemp.createTempSync().path;
    final blk = Int16List(512)..fillRange(0, 512, 1000);
    final r = ClipRecorder('normal', 1.0, folder: d);   // 1 s = 31.25 bloques
    for (int q = 0; q < 40; q++) {
      r.feed(q, blk);
    }
    r.feed(39, blk);                                      // repetido
    for (int q = 45; q < 120; q++) {
      r.feed(q, blk);                                     // hueco de 5
    }
    r.feed(0, blk);                                       // la placa se reinició
    r.feed(1, blk);
    r.stop();
    final files = Directory('$d/normal').listSync().map((e) => e.path).toList()..sort();
    expect((r.saved, files.length, r.lost), (3, 3, 5));
    final w = File(files.first).readAsBytesSync();
    final bd = ByteData.sublistView(w);
    expect(String.fromCharCodes(w.sublist(0, 4)), 'RIFF');
    expect(bd.getUint32(24, Endian.little), 16000);
    expect(bd.getUint32(40, Endian.little), 2 * 32 * 512);
    expect(w.length, 44 + 2 * 32 * 512);
  });

  test('FFT: 1 kHz cae en su bin con amplitud correcta', () {
    const n = 1024, fs = 48000;
    final x = [for (int i = 0; i < n; i++) 0.5 * math.sin(2 * math.pi * 1000 * i / fs)];
    final db = spectrumDb(x);
    int k = 0;
    for (int i = 1; i < db.length; i++) {
      if (db[i] > db[k]) k = i;
    }
    expect((k * fs / n - 1000).abs(), lessThan(fs / n));
    expect(db[k], greaterThan(-8));
  });

  test('Crudos: 16 trozos desordenados forman la trama', () {
    final raw = ByteData(1024 * 16);
    for (int n = 0; n < 1024; n++) {
      final v = (0.5 * math.sin(2 * math.pi * 1000 * n / 48000) * 8388608).round();
      raw.setUint32((n * 4 + 1) * 4, (v << 8) & 0xFFFFFFFF, Endian.little);
    }
    final body = raw.buffer.asUint8List();
    final sc = ScopeAssembler();
    final got = <bool>[];
    for (int c = 15; c >= 0; c--) {
      final h = ByteData(20)
        ..setUint8(0, 0x4D)
        ..setUint8(1, 0x49)
        ..setUint8(2, 0x43)
        ..setUint8(3, 0x53)
        ..setUint32(4, 7, Endian.little)
        ..setUint8(8, c)
        ..setUint8(9, 16);
      got.add(sc.feed(Uint8List.fromList([...h.buffer.asUint8List(), ...body.sublist(c * 1024, (c + 1) * 1024)])));
    }
    expect(got, [...List.filled(15, false), true]);
    expect((sc.frame![1].reduce(math.max) - 0.5).abs(), lessThan(1e-3));
    expect(sc.frame![0].every((v) => v == 0), isTrue);
  });

  test('Ventana del detector (UDP 5006)', () {
    final b = ByteData(44)
      ..setUint32(0, 0x46594152, Endian.little)
      ..setUint32(4, 9, Endian.little)
      ..setUint8(12, 5)
      ..setUint8(13, 1);
    for (int i = 0; i < 7; i++) {
      b.setFloat32(16 + 4 * i, i + 0.5, Endian.little);
    }
    final w = parseWindowPacket(b.buffer.asUint8List())!;
    expect((w.seq, w.valid, w.level, w.features.first, w.score), (9, 5, 1, 0.5, 6.5));
  });
}
