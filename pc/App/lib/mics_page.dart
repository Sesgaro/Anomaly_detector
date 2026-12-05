import 'dart:math' as math;
import 'dart:typed_data';
import 'package:material_ui/material_ui.dart';
import 'app_state.dart';
import 'audio.dart';
import 'dsp.dart';
import 'protocol.dart';
import 'theme.dart';
import 'widgets.dart';

/// Escuchar y grabar el haz; formas de onda y FFT (hechas en la PC) de los 4
/// micrófonos crudos (UDP 5009) y del haz diezmado (UDP 5007)
class MicsPage extends StatefulWidget {
  final AppController app;
  const MicsPage({super.key, required this.app});

  @override
  State<MicsPage> createState() => _MicsPageState();
}

class _MicsPageState extends State<MicsPage> {
  final _on = [true, true, true, true];
  late final _tick = Ticker();

  @override
  void dispose() {
    _tick.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: Listenable.merge([widget.app, _tick]),
        builder: (_, _) => Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 380, child: ListView(children: [_listenCard(), const SizedBox(height: 18), _recCard()])),
          const SizedBox(width: 18),
          Expanded(child: _signals()),
        ]),
      );

  Widget _listenCard() {
    final app = widget.app;
    final db = app.telemetry.beamDbfs.value;
    return RCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        CardTitle(Icons.headphones_rounded, 'Escuchar el haz'),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(
              child: Text('${db.toStringAsFixed(1)} dBFS',
                  style: ts(22, w: 700, code: true), overflow: TextOverflow.ellipsis)),
          MetricPill('perdidos', '${app.telemetry.lostBeamBlocks.value}'),
        ]),
        const SizedBox(height: 10),
        LevelBar((db + 90) / 90),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: app.player != null,
          onChanged: app.setListening,
          title: Text('Escuchar haz filtrado', style: ts(14, w: 500)),
          subtitle: Text('Por la salida de audio predeterminada (aplay)',
              style: ts(12, color: RaymodColors.onSurfaceVariant)),
        ),
        Text('Ganancia', style: ts(13, color: RaymodColors.onSurfaceVariant)),
        const SizedBox(height: 6),
        SegmentedButton<int>(
          showSelectedIcon: false,
          segments: [for (final g in [1, 4, 16, 64]) ButtonSegment(value: g, label: Text('×$g', style: ts(13)))],
          selected: {app.gain},
          onSelectionChanged: (s) => app.setGain(s.first),
        ),
      ]),
    );
  }

  Widget _recCard() {
    final app = widget.app, r = app.rec;
    final status = r == null
        ? (app.recMsg.isNotEmpty ? app.recMsg : 'Carpeta: pc/model/data/<etiqueta>/')
        : '${r.last != null ? 'Grabando en ${r.label}/ como ${r.prefix}' : 'En pausa (máquina quieta)'}\n'
            '${r.saved} clips · ${(r.n / kBeamRate).toStringAsFixed(1)} s del actual · ${r.lost} perdidos';
    return RCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        CardTitle(Icons.fiber_manual_record_rounded, 'Grabar clips'),
        const SizedBox(height: 14),
        Text('Etiqueta', style: ts(13, color: RaymodColors.onSurfaceVariant)),
        const SizedBox(height: 6),
        SegmentedButton<String>(
          showSelectedIcon: false,
          segments: [
            ButtonSegment(value: 'auto', label: Text('auto', style: ts(13))),
            ButtonSegment(value: 'normal', label: Text('normal', style: ts(13))),
            ButtonSegment(value: 'anomalia', label: Text('anomalía', style: ts(13))),
          ],
          selected: {app.recLabel},
          onSelectionChanged: r != null ? null : (s) => app.setRecOptions(label: s.first),
        ),
        const SizedBox(height: 12),
        Text('Largo del clip', style: ts(13, color: RaymodColors.onSurfaceVariant)),
        const SizedBox(height: 6),
        SegmentedButton<double>(
          showSelectedIcon: false,
          segments: [for (final s in [5.0, 10.0, 30.0]) ButtonSegment(value: s, label: Text('${s.round()} s', style: ts(13)))],
          selected: {app.recSeconds},
          onSelectionChanged: r != null ? null : (s) => app.setRecOptions(seconds: s.first),
        ),
        const SizedBox(height: 16),
        FilledButton.icon(
          style: r != null
              ? FilledButton.styleFrom(
                  backgroundColor: RaymodColors.failCont, foregroundColor: RaymodColors.failOn)
              : null,
          onPressed: app.root == null ? null : app.toggleRec,
          icon: Icon(r != null ? Icons.stop_rounded : Icons.fiber_manual_record_rounded),
          label: Text(r != null ? 'Detener' : 'Grabar',
              style: ts(14, w: 500, color: r != null ? RaymodColors.failOn : RaymodColors.onPrimary)),
        ),
        const SizedBox(height: 12),
        Text(status, style: ts(12, color: RaymodColors.onSurfaceVariant)),
        const SizedBox(height: 6),
        Text('"auto": música o impresora sin fallas → normal/; con fallas → anomalia/. '
            'Con la máquina quieta no se graba. Si se pierde un bloque, el clip se corta.',
            style: ts(12, color: RaymodColors.onSurfaceVariant)),
      ]),
    );
  }

  Widget _signals() {
    final t = widget.app.telemetry;
    final x = t.scopeFrame.value;
    final on = [for (int i = 0; i < 4; i++) if (_on[i]) i];
    Widget plot(String title, PlotPainter? p) => Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: ts(13, w: 600, color: RaymodColors.onSurfaceVariant)),
            const SizedBox(height: 6),
            Expanded(
              child: Container(
                decoration: BoxDecoration(
                    color: RaymodColors.surfaceLow, borderRadius: BorderRadius.circular(16)),
                clipBehavior: Clip.antiAlias,
                child: p == null
                    ? Center(child: Text('sin datos', style: ts(13, color: RaymodColors.onSurfaceVariant)))
                    : CustomPaint(size: Size.infinite, painter: p),
              ),
            ),
          ]),
        );

    // crudos: 1024 muestras a 48 kHz
    PlotPainter? rawWave, rawFft;
    String rawPeaks = '';
    if (x != null) {
      double amp = 1e-6;
      for (final i in on) {
        for (final v in x[i]) {
          amp = math.max(amp, v.abs());
        }
      }
      rawWave = PlotPainter([for (final i in on) (_every2(x[i]), RaymodColors.mics[i])],
          ymin: -amp, ymax: amp, xmax: 1024 / RaymodConst.scopeRate * 1000, yunit: 'FS', xunit: 'ms');
      final specs = [for (int i = 0; i < 4; i++) spectrumDb(x[i])];
      rawFft = PlotPainter([for (final i in on) (specs[i], RaymodColors.mics[i])],
          ymin: -140, ymax: 0, xmax: RaymodConst.scopeRate / 2000, yunit: 'dBFS', xunit: 'kHz');
      rawPeaks = [for (int i = 0; i < 4; i++) 'mic${i + 1} ${_peakHz(specs[i], RaymodConst.scopeRate)} Hz'].join('   ');
    }
    // haz: últimos 1024 a 16 kHz
    PlotPainter? beamWave, beamFft;
    String beamPeak = '';
    if (t.linksUp.value.contains(RaymodPorts.beam)) {
      final b = t.lastBeam(1024);
      final amp = math.max(1e-6, b.fold<double>(0, (m, v) => math.max(m, v.abs())));
      beamWave = PlotPainter([(_every2(b), RaymodColors.primary)],
          ymin: -amp, ymax: amp, xmax: 1024 / kBeamRate * 1000, yunit: 'FS', xunit: 'ms');
      final s = spectrumDb(b);
      beamFft = PlotPainter([(s, RaymodColors.primary)],
          ymin: -140, ymax: 0, xmax: kBeamRate / 2000, yunit: 'dBFS', xunit: 'kHz');
      beamPeak = 'pico ${_peakHz(s, kBeamRate)} Hz';
    }

    return RCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        CardTitle(Icons.mic_rounded, 'Señales',
            trailing: Row(children: [
              for (int i = 0; i < 4; i++)
                Padding(
                  padding: const EdgeInsets.only(left: 6),
                  child: FilterChip(
                    label: Text('mic ${i + 1}', style: ts(12, w: 600)),
                    selected: _on[i],
                    showCheckmark: false,
                    avatar: CircleAvatar(backgroundColor: RaymodColors.mics[i], radius: 5),
                    onSelected: (v) => setState(() => _on[i] = v),
                  ),
                ),
            ])),
        const SizedBox(height: 12),
        Expanded(
          child: Row(children: [
            plot('Crudos 48 kHz · forma de onda', rawWave),
            const SizedBox(width: 14),
            plot('Crudos · FFT de 1024 puntos', rawFft),
          ]),
        ),
        const SizedBox(height: 6),
        Text(rawPeaks, style: ts(12, code: true, color: RaymodColors.onSurfaceVariant)),
        const SizedBox(height: 12),
        Expanded(
          child: Row(children: [
            plot('Haz 16 kHz · forma de onda', beamWave),
            const SizedBox(width: 14),
            plot('Haz · FFT de 1024 puntos', beamFft),
          ]),
        ),
        const SizedBox(height: 6),
        Text(beamPeak, style: ts(12, code: true, color: RaymodColors.onSurfaceVariant)),
      ]),
    );
  }

  static List<double> _every2(List<double> v) => [for (int i = 0; i < v.length; i += 2) v[i]];

  /// Frecuencia del bin más alto arriba de 50 Hz
  static int _peakHz(Float64List db, int fs) {
    final n = (db.length - 1) * 2;
    int best = -1;
    for (int k = 0; k < db.length; k++) {
      if (k * fs / n > 50 && (best < 0 || db[k] > db[best])) best = k;
    }
    return (best * fs / n).round();
  }
}
