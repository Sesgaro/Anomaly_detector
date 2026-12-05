import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'app_state.dart';
import 'maquina.dart';
import 'theme.dart';
import 'widgets.dart';

/// Teclado de la PC → semitono desde el do de la octava (como en los DAW)
const keymap = {
  'A': 0, 'W': 1, 'S': 2, 'E': 3, 'D': 4, 'F': 5, 'T': 6, 'G': 7, 'Y': 8, 'H': 9,
  'U': 10, 'J': 11, 'K': 12, 'O': 13, 'L': 14, 'P': 15, ';': 16,
};

/// Canciones, modo impresora, fallas y teclado: todo va a la SKR Pico por USB-MIDI
class MidisPage extends StatefulWidget {
  final AppController app;
  const MidisPage({super.key, required this.app});

  @override
  State<MidisPage> createState() => _MidisPageState();
}

class _MidisPageState extends State<MidisPage> {
  final _focus = FocusNode();
  late final _tick = Ticker();
  // misma lista en cada reconstrucción (cada 200 ms): si cambia, el menú se reinicia y parpadea
  late final _entries = [
    for (final p in widget.app.songs)
      DropdownMenuEntry(value: p, label: p.split('/').last.replaceAll('_3voces.mid', '').replaceAll('_', ' '))
  ];

  @override
  void dispose() {
    _focus.dispose();
    _tick.dispose();
    super.dispose();
  }

  KeyEventResult _onKey(FocusNode _, KeyEvent e) {
    if (!_focus.hasPrimaryFocus) return KeyEventResult.ignored;   // escribiendo en la búsqueda
    final k = e.logicalKey.keyLabel.toUpperCase();
    final app = widget.app;
    if (e is KeyRepeatEvent) return keymap.containsKey(k) ? KeyEventResult.handled : KeyEventResult.ignored;
    final down = e is KeyDownEvent;
    if (keymap.containsKey(k)) {
      app.setNote(keymap[k]!, down);
      return KeyEventResult.handled;
    }
    if (down && (k == 'Z' || k == 'X')) {
      app.shiftOctave(k == 'Z' ? -1 : 1);
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) => Focus(
        focusNode: _focus,
        autofocus: true,
        onKeyEvent: _onKey,
        child: ListenableBuilder(
          listenable: Listenable.merge([widget.app, _tick]),
          builder: (_, _) {
            final app = widget.app;
            return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(
                flex: 5,
                child: ListView(children: [
                  _songCard(app),
                  const SizedBox(height: 18),
                  _machineCard(app),
                ]),
              ),
              const SizedBox(width: 18),
              Expanded(flex: 6, child: _keyboardCard(app)),
            ]);
          },
        ),
      );

  Widget _songCard(AppController app) {
    final s = app.song;
    String mmss(double t) => '${t ~/ 60}:${(t.toInt() % 60).toString().padLeft(2, '0')}';
    return RCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        CardTitle(Icons.queue_music_rounded, 'Canción',
            trailing: MetricPill('SKR Pico',
                app.midi.ok ? 'conectada' : app.midi.waiting ? 'ocupada' : 'no encontrada',
                color: app.midi.ok ? RaymodColors.okCont : app.midi.waiting ? RaymodColors.warnCont : RaymodColors.failCont,
                textColor: app.midi.ok ? RaymodColors.okOn : app.midi.waiting ? RaymodColors.warnOn : RaymodColors.failOn)),
        const SizedBox(height: 14),
        DropdownMenu<String>(
          key: ValueKey(app.songPath),
          initialSelection: app.songPath,
          expandedInsets: EdgeInsets.zero,
          textStyle: ts(14),
          menuHeight: 360,
          enableFilter: true,
          requestFocusOnTap: true,   // se puede escribir para buscar
          dropdownMenuEntries: _entries,
          onSelected: (p) => p == null ? null : app.loadSong(p),
        ),
        const SizedBox(height: 14),
        Row(children: [
          FilledButton.icon(
            onPressed: app.songs.isEmpty ? null : app.playPause,
            icon: Icon(s.playing ? Icons.pause_rounded : Icons.play_arrow_rounded),
            label: Text(s.playing ? 'Pausar' : 'Reproducir', style: ts(14, w: 500, color: RaymodColors.onPrimary)),
          ),
          const SizedBox(width: 10),
          FilledButton.tonalIcon(
            onPressed: s.stop,
            icon: const Icon(Icons.stop_rounded),
            label: Text('Detener', style: ts(14, w: 500, color: RaymodColors.onSecondaryCont)),
          ),
          const Spacer(),
          if (s.ev.isNotEmpty) Text('${mmss(s.t)} / ${mmss(s.length)}', style: ts(14, code: true)),
        ]),
        const SizedBox(height: 10),
        LevelBar(s.length > 0 ? s.t / s.length : 0),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: app.loopAll,
          onChanged: app.setLoop,
          title: Text('Todas en bucle', style: ts(14, w: 500)),
          subtitle: Text('Para grabar horas seguidas', style: ts(12, color: RaymodColors.onSurfaceVariant)),
        ),
        if (app.songMsg.isNotEmpty) Text(app.songMsg, style: ts(12, color: RaymodColors.fail)),
      ]),
    );
  }

  Widget _machineCard(AppController app) {
    final m = app.machine;
    final tag = m.tag();
    return RCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        CardTitle(Icons.precision_manufacturing_outlined, 'Máquina'),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: m.printing,
          onChanged: app.setPrinting,
          title: Text('Modo impresora 3D', style: ts(14, w: 500)),
          subtitle: Text('La SKR mueve los motores sola', style: ts(12, color: RaymodColors.onSurfaceVariant)),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: app.stopOnAnomaly,
          onChanged: app.setStopOnAnomaly,
          title: Text('Detener en anomalía', style: ts(14, w: 500)),
          subtitle: Text(app.stopMsg.isEmpty ? 'Si la placa marca ANOMALIA, la SKR se detiene' : app.stopMsg,
              style: ts(12, color: app.stopMsg.isEmpty ? RaymodColors.onSurfaceVariant : RaymodColors.anom)),
        ),
        const SizedBox(height: 4),
        for (int k = 0; k < faults.length; k++) ...[
          Text(faults[k].$1, style: ts(14, w: 600)),
          Text(faults[k].$3, style: ts(12, color: RaymodColors.onSurfaceVariant)),
          Row(children: [
            for (int mi = 0; mi < 4; mi++)
              Expanded(
                child: k == 4
                    ? CheckboxListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        controlAffinity: ListTileControlAffinity.leading,
                        title: Text(motors[mi], style: ts(13, w: 600)),
                        value: (m.values[(k, mi)] ?? 0) >= 64,
                        onChanged: (v) => m.fault(k, mi, v! ? 127 : 0),
                      )
                    : Row(children: [
                        Text(motors[mi], style: ts(13, w: 600, color: RaymodColors.onSurfaceVariant)),
                        Expanded(
                          child: _FaultSlider(
                            value: m.values[(k, mi)] ?? 0,
                            onEnd: (v) => m.fault(k, mi, v),
                          ),
                        ),
                      ]),
              ),
          ]),
          const SizedBox(height: 6),
        ],
        Row(children: [
          FilledButton.tonalIcon(
            onPressed: m.clear,
            icon: const Icon(Icons.healing_rounded),
            label: Text('Quitar todas', style: ts(14, w: 500, color: RaymodColors.onSecondaryCont)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(tag.isEmpty ? 'Sin fallas activas' : tag.replaceAll('+', ', '),
                style: ts(13, w: 600, color: tag.isEmpty ? RaymodColors.onSurfaceVariant : RaymodColors.anom)),
          ),
        ]),
        const SizedBox(height: 8),
        Text(
          'Las fallas se aplican a lo que esté sonando (canción, teclado o impresora). '
          'Con la etiqueta "auto", cada clip va a normal/ o anomalia/ según las fallas activas.',
          style: ts(12, color: RaymodColors.onSurfaceVariant),
        ),
      ]),
    );
  }

  Widget _keyboardCard(AppController app) {
    final o = app.octaveBase ~/ 12;
    return RCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        CardTitle(Icons.piano_rounded, 'Teclado',
            trailing: Row(children: [
              IconButton.filledTonal(
                  onPressed: () => app.shiftOctave(-1), icon: const Icon(Icons.remove_rounded), tooltip: 'Z'),
              const SizedBox(width: 6),
              MetricPill('octava', 'do${o - 1}–si$o'),
              const SizedBox(width: 6),
              IconButton.filledTonal(
                  onPressed: () => app.shiftOctave(1), icon: const Icon(Icons.add_rounded), tooltip: 'X'),
            ])),
        const SizedBox(height: 18),
        Expanded(child: _Piano(app: app, onTap: _focus.requestFocus)),
        const SizedBox(height: 14),
        Row(children: [
          Expanded(
            child: Text(
              'Teclas A W S E D F T G Y H U J K O L P ; (mantenlas para sostener la nota) · Z / X cambian de octava. '
              'Si no responde, haz clic en el piano.',
              style: ts(12, color: RaymodColors.onSurfaceVariant),
            ),
          ),
          const SizedBox(width: 12),
          FilledButton.tonalIcon(
            onPressed: app.silence,
            icon: const Icon(Icons.volume_off_rounded),
            label: Text('Silencio', style: ts(14, w: 500, color: RaymodColors.onSecondaryCont)),
          ),
        ]),
      ]),
    );
  }
}

/// Deslizador 0–127 que manda el valor al soltar (como on_change_end del panel)
class _FaultSlider extends StatefulWidget {
  final int value;
  final ValueChanged<int> onEnd;
  const _FaultSlider({required this.value, required this.onEnd});

  @override
  State<_FaultSlider> createState() => _FaultSliderState();
}

class _FaultSliderState extends State<_FaultSlider> {
  double? _drag;

  @override
  Widget build(BuildContext context) => Slider(
        value: _drag ?? widget.value.toDouble(),
        max: 127,
        divisions: 127,
        label: '${(_drag ?? widget.value).round()}',
        onChanged: (v) => setState(() => _drag = v),
        onChangeEnd: (v) {
          setState(() => _drag = null);
          widget.onEnd(v.round());
        },
      );
}

/// Dos octavas; se toca con clic sostenido
class _Piano extends StatelessWidget {
  final AppController app;
  final VoidCallback onTap;
  const _Piano({required this.app, required this.onTap});

  static const white = [0, 2, 4, 5, 7, 9, 11];

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (_, c) {
        final kw = c.maxWidth / 14, kh = c.maxHeight;
        Widget key(int semi, double left, bool black) {
          final on = app.keysDown.contains(app.octaveBase + semi);
          return Positioned(
            left: left,
            top: 0,
            child: Listener(
              onPointerDown: (_) {
                onTap();
                app.setNote(semi, true);
              },
              onPointerUp: (_) => app.setNote(semi, false),
              onPointerCancel: (_) => app.setNote(semi, false),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 60),
                width: black ? kw * 0.6 : kw - 4,
                height: black ? kh * 0.6 : kh,
                decoration: BoxDecoration(
                  color: on
                      ? RaymodColors.primary
                      : black
                          ? RaymodColors.surface
                          : RaymodColors.onSurface,
                  borderRadius: BorderRadius.vertical(bottom: Radius.circular(black ? 8 : 14)),
                  border: black ? Border.all(color: RaymodColors.outlineVariant) : null,
                ),
                alignment: Alignment.bottomCenter,
                padding: const EdgeInsets.only(bottom: 10),
                child: black
                    ? null
                    : Text(_label(semi),
                        style: ts(11, w: 600, color: on ? RaymodColors.onPrimary : RaymodColors.surfaceHigh)),
              ),
            ),
          );
        }

        final whites = <Widget>[], blacks = <Widget>[];
        for (int o = 0; o < 2; o++) {
          for (int i = 0; i < 7; i++) {
            final x = (o * 7 + i) * kw, w = white[i];
            whites.add(key(o * 12 + w, x, false));
            if (const [0, 2, 5, 7, 9].contains(w)) blacks.add(key(o * 12 + w + 1, x + kw * 0.7, true));
          }
        }
        return Stack(children: [...whites, ...blacks]);
      });

  static String _label(int semi) {
    final k = keymap.entries.where((e) => e.value == semi);
    return k.isEmpty ? '' : k.first.key;
  }
}
