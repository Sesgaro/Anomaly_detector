import 'dart:math' as math;
import 'dart:typed_data';
import 'package:fl_chart/fl_chart.dart';
import 'package:material_ui/material_ui.dart';
import 'protocol.dart';
import 'telemetry.dart';
import 'theme.dart';
import 'widgets.dart';

/// Gráficas: haz, DOA, tendencia del score del autoencoder y detector (Isolation Forest)
class TelemetryDashboard extends StatelessWidget {
  final TelemetryController controller;
  const TelemetryDashboard({super.key, required this.controller});

  @override
  Widget build(BuildContext context) => Column(children: [
        Expanded(
          flex: 5,
          child: Row(children: [
            Expanded(flex: 2, child: _BeamWaveformCard(controller: controller)),
            const SizedBox(width: 18),
            Expanded(child: _DoaRadarCard(controller: controller)),
          ]),
        ),
        const SizedBox(height: 18),
        Expanded(
          flex: 5,
          child: Row(children: [
            Expanded(flex: 2, child: _AnomalyTrendCard(controller: controller)),
            const SizedBox(width: 18),
            Expanded(child: _DetectorCard(controller: controller)),
          ]),
        ),
      ]);
}

Color levelColor(AlertLevel? l) => switch (l) {
      AlertLevel.normal => RaymodColors.okCont,
      AlertLevel.advertencia => RaymodColors.warnCont,
      AlertLevel.anomalia => RaymodColors.anomCont,
      AlertLevel.falla => RaymodColors.failCont,
      null => RaymodColors.offCont,
    };

Color levelOn(AlertLevel? l) => switch (l) {
      AlertLevel.normal => RaymodColors.okOn,
      AlertLevel.advertencia => RaymodColors.warnOn,
      AlertLevel.anomalia => RaymodColors.anomOn,
      AlertLevel.falla => RaymodColors.failOn,
      null => RaymodColors.offOn,
    };

/// 1. Osciloscopio del haz filtrado (UDP 5007)
class _BeamWaveformCard extends StatelessWidget {
  final TelemetryController controller;
  const _BeamWaveformCard({required this.controller});

  @override
  Widget build(BuildContext context) => RCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          CardTitle(
            Icons.graphic_eq_rounded,
            'Haz (16 kHz)',
            trailing: ValueListenableBuilder<double>(
              valueListenable: controller.beamDbfs,
              builder: (_, db, _) => ValueListenableBuilder<int>(
                valueListenable: controller.lostBeamBlocks,
                builder: (_, lost, _) => Row(children: [
                  MetricPill('nivel', '${db.toStringAsFixed(1)} dBFS'),
                  const SizedBox(width: 8),
                  Tooltip(
                    message: 'Clic: poner en cero',
                    child: InkWell(
                      borderRadius: BorderRadius.circular(18),
                      onTap: controller.resetLostCounter,
                      child: MetricPill('perdidos', '$lost'),
                    ),
                  ),
                ]),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Expanded(
            child: RepaintBoundary(
              child: ValueListenableBuilder<int>(
                valueListenable: controller.waveformTick,
                builder: (_, _, _) => CustomPaint(
                  size: Size.infinite,
                  painter: _WaveformPainter(controller.beamBuffer, controller.beamWriteIndex),
                ),
              ),
            ),
          ),
        ]),
      );
}

class _WaveformPainter extends CustomPainter {
  final Float32List buffer;
  final int writeIndex;
  _WaveformPainter(this.buffer, this.writeIndex);

  @override
  void paint(Canvas canvas, Size size) {
    final grid = Paint()
      ..color = RaymodColors.outlineVariant
      ..strokeWidth = 1;
    for (final r in [0.25, 0.5, 0.75]) {
      canvas.drawLine(Offset(0, size.height * r), Offset(size.width, size.height * r), grid);
    }
    // autoescala: el haz llega bajo (−40 a −70 dBFS)
    double peak = 1e-4;
    for (final v in buffer) {
      peak = math.max(peak, v.abs());
    }
    final mid = size.height / 2, k = mid * 0.9 / peak;
    final path = Path();
    final len = buffer.length;
    for (int i = 0; i < len; i++) {
      final x = i * size.width / (len - 1), y = mid - buffer[(writeIndex + i) % len] * k;
      i == 0 ? path.moveTo(x, y) : path.lineTo(x, y);
    }
    canvas.drawPath(
        path,
        Paint()
          ..color = RaymodColors.primary
          ..strokeWidth = 2
          ..style = PaintingStyle.stroke);
  }

  @override
  bool shouldRepaint(covariant _WaveformPainter old) => true;
}

/// 2. Radar del ángulo de llegada
class _DoaRadarCard extends StatelessWidget {
  final TelemetryController controller;
  const _DoaRadarCard({required this.controller});

  @override
  Widget build(BuildContext context) => RCard(
        child: ValueListenableBuilder<StatusPacket?>(
          valueListenable: controller.latestStatus,
          builder: (_, st, _) {
            final a = st?.doaDeg;
            return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              CardTitle(Icons.explore_outlined, 'DOA',
                  trailing: Text(a != null ? '${a.toStringAsFixed(0)}°' : 'sin fuente',
                      style: ts(16,
                          w: 700,
                          code: a != null,
                          color: a != null ? RaymodColors.primary : RaymodColors.onSurfaceVariant))),
              const SizedBox(height: 8),
              Expanded(child: CustomPaint(size: Size.infinite, painter: _DoaRadarPainter(a))),
            ]);
          },
        ),
      );
}

class _DoaRadarPainter extends CustomPainter {
  final double? doaDeg;
  _DoaRadarPainter(this.doaDeg);

  // 0° izquierda, 90° frente (arriba), 180° derecha
  double _rad(double deg) => math.pi + deg * math.pi / 180.0;

  @override
  void paint(Canvas canvas, Size size) {
    final c = Offset(size.width / 2, size.height / 2);
    final r = math.min(size.width, size.height) / 2 - 24;
    if (r <= 0) return;
    final grid = Paint()
      ..color = RaymodColors.outlineVariant
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.2;
    canvas.drawCircle(c, r, Paint()..color = RaymodColors.surfaceHigh);
    for (final f in [0.33, 0.66, 1.0]) {
      canvas.drawCircle(c, r * f, grid);
    }
    canvas.drawLine(Offset(c.dx - r, c.dy), Offset(c.dx + r, c.dy), grid);
    canvas.drawLine(Offset(c.dx, c.dy - r), Offset(c.dx, c.dy + r), grid);
    if (doaDeg != null) {
      final a = _rad(doaDeg!);
      final tip = Offset(c.dx + r * math.cos(a), c.dy + r * math.sin(a));
      canvas.drawLine(
          c,
          tip,
          Paint()
            ..color = RaymodColors.primary
            ..strokeWidth = 3
            ..strokeCap = StrokeCap.round);
      canvas.drawCircle(tip, 6, Paint()..color = RaymodColors.primary);
    }
    _label(canvas, '90° frente', Offset(c.dx, c.dy - r - 12));
    _label(canvas, '270° atrás', Offset(c.dx, c.dy + r + 12));
    _label(canvas, '0°', Offset(c.dx - r - 14, c.dy));
    _label(canvas, '180°', Offset(c.dx + r + 16, c.dy));
  }

  void _label(Canvas canvas, String t, Offset p) {
    final tp = TextPainter(
        text: TextSpan(text: t, style: ts(11, color: RaymodColors.onSurfaceVariant)),
        textDirection: TextDirection.ltr)
      ..layout();
    tp.paint(canvas, Offset(p.dx - tp.width / 2, p.dy - tp.height / 2));
  }

  @override
  bool shouldRepaint(covariant _DoaRadarPainter old) => old.doaDeg != doaDeg;
}

/// 3. Tendencia del score del autoencoder
class _AnomalyTrendCard extends StatelessWidget {
  final TelemetryController controller;
  const _AnomalyTrendCard({required this.controller});

  @override
  Widget build(BuildContext context) => RCard(
        child: ValueListenableBuilder<StatusPacket?>(
          valueListenable: controller.latestStatus,
          builder: (_, st, _) => ValueListenableBuilder<List<TrendPoint>>(
            valueListenable: controller.trend,
            builder: (_, pts, _) {
              final lvl = st?.level;
              final line = switch (lvl) {
                AlertLevel.advertencia => RaymodColors.warn,
                AlertLevel.anomalia => RaymodColors.anom,
                AlertLevel.falla => RaymodColors.fail,
                _ => RaymodColors.primary,
              };
              final maxY = math.max(1.0, pts.fold<double>(0, (m, p) => math.max(m, p.audioScore)) * 1.2);
              final span = pts.length < 2 ? 1.0 : pts.last.uptimeSec - pts.first.uptimeSec;
              return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                CardTitle(Icons.insights_rounded, 'Autoencoder',
                    trailing: Row(children: [
                      MetricPill('score', st?.audioScore?.toStringAsFixed(3) ?? '--'),
                      const SizedBox(width: 8),
                      MetricPill('nivel', lvl?.label ?? 'SIN ENLACE',
                          color: levelColor(lvl), textColor: levelOn(lvl)),
                    ])),
                const SizedBox(height: 16),
                Expanded(
                  child: LineChart(
                    duration: const Duration(milliseconds: 120),
                    LineChartData(
                      minY: 0,
                      maxY: maxY,
                      gridData: FlGridData(
                        drawVerticalLine: false,
                        horizontalInterval: maxY / 4,
                        getDrawingHorizontalLine: (_) =>
                            const FlLine(color: RaymodColors.outlineVariant, strokeWidth: 1),
                      ),
                      titlesData: FlTitlesData(
                        topTitles: const AxisTitles(),
                        rightTitles: const AxisTitles(),
                        leftTitles: AxisTitles(
                          sideTitles: SideTitles(
                            showTitles: true,
                            reservedSize: 38,
                            getTitlesWidget: (v, _) => Text(v.toStringAsFixed(2),
                                style: ts(10, code: true, color: RaymodColors.onSurfaceVariant)),
                          ),
                        ),
                        bottomTitles: AxisTitles(
                          sideTitles: SideTitles(
                            showTitles: true,
                            reservedSize: 24,
                            interval: math.max(1.0, (span / 4).ceilToDouble()),
                            getTitlesWidget: (v, _) => Text('${v.toInt()} s',
                                style: ts(10, code: true, color: RaymodColors.onSurfaceVariant)),
                          ),
                        ),
                      ),
                      borderData: FlBorderData(show: false),
                      lineBarsData: [
                        LineChartBarData(
                          spots: [for (final p in pts) FlSpot(p.uptimeSec, p.audioScore)],
                          isCurved: true,
                          color: line,
                          barWidth: 2.8,
                          dotData: const FlDotData(show: false),
                          belowBarData: BarAreaData(show: true, color: line.withValues(alpha: 0.16)),
                        ),
                      ],
                    ),
                  ),
                ),
              ]);
            },
          ),
        ),
      );
}

/// 4. Detector: ventanas de 1 s con 6 variables y el score del Isolation Forest (UDP 5006)
class _DetectorCard extends StatelessWidget {
  final TelemetryController controller;
  const _DetectorCard({required this.controller});

  static const _labels = {
    'ae': 'score AE',
    'vib_rms': 'vibración RMS',
    'vib_crest': 'cresta',
    'vib_kurt': 'curtosis',
    'i_mean': 'corriente media',
    'i_std': 'corriente desv.',
  };

  @override
  Widget build(BuildContext context) => RCard(
        child: ValueListenableBuilder<WindowPacket?>(
          valueListenable: controller.latestWindow,
          builder: (_, w, _) {
            final noModel = w == null || w.score < 0;
            final lvl = w == null ? null : AlertLevel.fromCode(math.min(w.level, 2));
            return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              CardTitle(Icons.forest_outlined, 'Detector (IF)'),
              const SizedBox(height: 12),
              Row(children: [
                Text(noModel ? (w == null ? '--' : 'sin modelo') : w.score.toStringAsFixed(3),
                    style: ts(30, w: 800, code: !noModel)),
                const Spacer(),
                if (!noModel)
                  MetricPill('nivel', lvl!.label, color: levelColor(lvl), textColor: levelOn(lvl)),
              ]),
              const SizedBox(height: 10),
              Expanded(
                child: ListView(children: [
                  for (int i = 0; i < 6; i++)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 3),
                      child: Row(children: [
                        Text(_labels[WindowPacket.names[i]]!,
                            style: ts(13, color: RaymodColors.onSurfaceVariant)),
                        const Spacer(),
                        Text(w == null ? '--' : w.features[i].toStringAsFixed(3), style: ts(13, code: true)),
                      ]),
                    ),
                  if (w != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Text(
                        'Fuentes: ${[
                          if (w.valid & 1 != 0) 'audio',
                          if (w.valid & 2 != 0) 'vibración',
                          if (w.valid & 4 != 0) 'corriente'
                        ].join(', ')}',
                        style: ts(12, color: RaymodColors.onSurfaceVariant),
                      ),
                    ),
                ]),
              ),
            ]);
          },
        ),
      );
}
