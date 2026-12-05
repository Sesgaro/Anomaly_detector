import 'dart:math' as math;
import 'package:material_ui/material_ui.dart';
import 'protocol.dart';
import 'telemetry.dart';
import 'theme.dart';
import 'widgets.dart';

enum RaymodUiState { disconnected, syncing, ethernetConnected, normal, warning, critical }

RaymodUiState resolveUiState(StatusPacket? status, bool statusUp) {
  if (!statusUp) return status == null ? RaymodUiState.disconnected : RaymodUiState.syncing;
  if (status == null) return RaymodUiState.syncing;
  if (status.audioScore == null && status.vibMg == null && status.motorMa == null) {
    return RaymodUiState.ethernetConnected;
  }
  return switch (status.level) {
    AlertLevel.normal => RaymodUiState.normal,
    AlertLevel.advertencia => RaymodUiState.warning,
    AlertLevel.anomalia || AlertLevel.falla => RaymodUiState.critical,
  };
}

/// Píldora de estado de la barra superior
class StatusPill extends StatelessWidget {
  final RaymodUiState state;
  const StatusPill(this.state, {super.key});

  @override
  Widget build(BuildContext context) {
    final (label, icon, bg, fg) = switch (state) {
      RaymodUiState.normal ||
      RaymodUiState.ethernetConnected =>
        ('Normal', Icons.check_rounded, RaymodColors.okCont, RaymodColors.okOn),
      RaymodUiState.warning =>
        ('Advertencia', Icons.warning_amber_rounded, RaymodColors.warnCont, RaymodColors.warnOn),
      RaymodUiState.critical =>
        ('Anomalía', Icons.close_rounded, RaymodColors.failCont, RaymodColors.failOn),
      RaymodUiState.disconnected =>
        ('Sin enlace', Icons.sentiment_dissatisfied_outlined, RaymodColors.offCont, RaymodColors.offOn),
      RaymodUiState.syncing => ('Sincronizando', Icons.sync_rounded, RaymodColors.offCont, RaymodColors.offOn),
    };
    return AnimatedContainer(
      duration: const Duration(milliseconds: 240),
      width: 300,
      height: 48,
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(24)),
      child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
        Icon(icon, color: fg, size: 22),
        const SizedBox(width: 10),
        Text(label, style: ts(18, w: 500, color: fg)),
      ]),
    );
  }
}

/// Vista principal: medidor (izq) y estado + 3 sensores (der)
class HomePage extends StatelessWidget {
  final TelemetryController controller;
  const HomePage({super.key, required this.controller});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<StatusPacket?>(
      valueListenable: controller.latestStatus,
      builder: (_, status, _) => ValueListenableBuilder<Set<int>>(
        valueListenable: controller.linksUp,
        builder: (_, up, _) {
          final ui = resolveUiState(status, up.contains(RaymodPorts.status));
          final live = ui != RaymodUiState.disconnected && ui != RaymodUiState.syncing;
          final audio = status?.audioScore, vib = status?.vibMg, cur = status?.motorMa;
          // Resumen: 100 = audio sin error; baja con el score del autoencoder
          final summary = !live || status == null
              ? 0
              : audio == null
                  ? 100
                  : ((1.0 - audio).clamp(0.0, 1.0) * 100).round();
          final blob = switch (ui) {
            RaymodUiState.warning => RaymodColors.warnCont,
            RaymodUiState.critical => RaymodColors.failCont,
            RaymodUiState.disconnected || RaymodUiState.syncing => RaymodColors.offCont,
            _ => RaymodColors.primaryCont,
          };
          return Row(children: [
            Expanded(
              flex: 11,
              child: Column(children: [
                Expanded(
                  child: Center(
                    child: AspectRatio(
                      aspectRatio: 1,
                      child: Padding(
                        padding: const EdgeInsets.all(8),
                        child: CustomPaint(
                          painter: _ExpressiveGaugePainter(progress: summary / 100.0, blobColor: blob),
                          child: Center(
                            child: Column(mainAxisSize: MainAxisSize.min, children: [
                              Text('$summary', style: ts(82, w: 800, height: 1.0)),
                              const SizedBox(height: 6),
                              Text('Resumen', style: ts(18, w: 500, color: RaymodColors.onSurfaceVariant)),
                            ]),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  status?.doaDeg != null ? 'DOA · ${status!.doaDeg!.round()}°' : 'DOA · sin fuente',
                  style: ts(18, w: 600, color: RaymodColors.onSurfaceVariant),
                ),
              ]),
            ),
            const SizedBox(width: 40),
            Expanded(
              flex: 9,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _ComponentStateCard(ui: ui, status: status),
                  const SizedBox(height: 28),
                  _SensorMetric(
                    icon: Icons.graphic_eq_rounded,
                    label: 'Audio (error del autoencoder)',
                    value: audio?.toStringAsFixed(3) ?? 'sin dato',
                    progress: audio == null ? 0 : audio.clamp(0.04, 1.0),
                  ),
                  const SizedBox(height: 24),
                  _SensorMetric(
                    icon: Icons.vibration_rounded,
                    label: 'Vibración (RMS)',
                    value: vib != null ? '$vib mg' : 'sin dato',
                    progress: vib == null ? 0 : (vib / 250.0).clamp(0.04, 1.0),
                  ),
                  const SizedBox(height: 24),
                  _SensorMetric(
                    icon: Icons.bolt_rounded,
                    label: 'Corriente del motor',
                    value: cur != null ? '$cur mA' : 'sin dato',
                    progress: cur == null ? 0 : (cur.abs() / 2000.0).clamp(0.04, 1.0),
                  ),
                ],
              ),
            ),
          ]);
        },
      ),
    );
  }
}

enum _CloudMood { happy, syncing, sad }

class _ComponentStateCard extends StatelessWidget {
  final RaymodUiState ui;
  final StatusPacket? status;
  const _ComponentStateCard({required this.ui, required this.status});

  @override
  Widget build(BuildContext context) {
    final (mood, title, sub) = switch (ui) {
      RaymodUiState.disconnected => (_CloudMood.sad, 'Placa', 'Sin datos por Ethernet'),
      RaymodUiState.syncing => (_CloudMood.syncing, 'Placa', 'Sincronizando…'),
      RaymodUiState.ethernetConnected => (_CloudMood.happy, 'Placa', 'Ethernet conectado, sensores sin dato'),
      _ => (
          _CloudMood.happy,
          'Estado: ${status!.level.label.toLowerCase()}',
          'Encendida hace ${_uptime(status!.uptimeSec)}'
        ),
    };
    return RCard(
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 18),
      color: RaymodColors.surfaceHigh,
      child: Row(children: [
        SizedBox(width: 58, height: 44, child: CustomPaint(painter: _CloudStatePainter(mood: mood))),
        const SizedBox(width: 18),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: ts(19, w: 700)),
            const SizedBox(height: 2),
            Text(sub,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: ts(14, color: RaymodColors.onSurfaceVariant)),
          ]),
        ),
      ]),
    );
  }

  static String _uptime(double s) {
    final m = s ~/ 60;
    return m >= 60 ? '${m ~/ 60} h ${m % 60} min' : m > 0 ? '$m min' : '${s.round()} s';
  }
}

class _SensorMetric extends StatelessWidget {
  final IconData icon;
  final String label, value;
  final double progress;
  const _SensorMetric({required this.icon, required this.label, required this.value, required this.progress});

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(icon, color: RaymodColors.primary, size: 22),
          const SizedBox(width: 10),
          Text(label, style: ts(16, color: RaymodColors.onSurfaceVariant)),
        ]),
        const SizedBox(height: 6),
        Text(value, style: ts(22, w: 700, code: true)),
        const SizedBox(height: 10),
        LevelBar(progress),
      ]);
}

/// Contenido del diálogo "Acerca de": enlaces UDP y qué es la app
class AboutContent extends StatelessWidget {
  final TelemetryController controller;
  const AboutContent({super.key, required this.controller});

  static const _names = {
    RaymodPorts.status: 'estado',
    RaymodPorts.window: 'detector',
    RaymodPorts.beam: 'haz 16 kHz',
    RaymodPorts.scope: 'micrófonos crudos',
  };

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(
          'RAY-MOD: detector embebido de anomalías acústicas y de vibración en una NUCLEO-H745ZI-Q '
          '(arreglo de 4 micrófonos, SRP-PHAT, beamforming y autoencoder a 16 kHz). '
          'La app solo escucha a la placa (192.168.77.2) por UDP.',
          style: ts(15, height: 1.45, color: RaymodColors.onSurfaceVariant),
        ),
        const SizedBox(height: 20),
        ValueListenableBuilder<Set<int>>(
          valueListenable: controller.linksUp,
          builder: (_, up, _) => Wrap(spacing: 10, runSpacing: 10, children: [
            for (final e in _names.entries)
              MetricPill('UDP ${e.key} · ${e.value}', up.contains(e.key) ? 'activo' : 'sin señal',
                  color: up.contains(e.key) ? RaymodColors.okCont : RaymodColors.surfaceHighest,
                  textColor: up.contains(e.key) ? RaymodColors.okOn : RaymodColors.onSurfaceVariant),
          ]),
        ),
      ]);
}

/// Figura lobulada y arco de progreso con nodo viajero
class _ExpressiveGaugePainter extends CustomPainter {
  final double progress;
  final Color blobColor;
  _ExpressiveGaugePainter({required this.progress, required this.blobColor});

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final ringRadius = math.min(size.width, size.height) / 2 - 16;
    final p = progress.clamp(0.0, 1.0);
    const start = -math.pi / 2;
    final end = start + 2 * math.pi * p;
    final rect = Rect.fromCircle(center: center, radius: ringRadius);

    // anillo relleno (par-impar): un círculo con trazo grueso deja esquinas grises en Impeller (GL)
    canvas.drawPath(
        Path()
          ..fillType = PathFillType.evenOdd
          ..addOval(Rect.fromCircle(center: center, radius: ringRadius + 7))
          ..addOval(Rect.fromCircle(center: center, radius: ringRadius - 7)),
        Paint()..color = RaymodColors.surfaceHigh);
    if (p > 0.001) {
      canvas.drawArc(
          rect,
          start,
          2 * math.pi * p,
          false,
          Paint()
            ..color = RaymodColors.primary
            ..style = PaintingStyle.stroke
            ..strokeCap = p >= 0.999 ? StrokeCap.butt : StrokeCap.round
            ..strokeWidth = 14);
    }

    // Figura de 8 lóbulos (Material 3 Expressive)
    final base = ringRadius * 0.68, amp = ringRadius * 0.065;
    final blob = Path();
    for (int i = 0; i <= 240; i++) {
      final th = i / 240 * 2 * math.pi;
      final r = base + amp * math.cos(8 * th);
      final pt = Offset(center.dx + r * math.cos(th), center.dy + r * math.sin(th));
      i == 0 ? blob.moveTo(pt.dx, pt.dy) : blob.lineTo(pt.dx, pt.dy);
    }
    canvas.drawPath(blob..close(), Paint()..color = blobColor);

    final knob = Offset(center.dx + ringRadius * math.cos(end), center.dy + ringRadius * math.sin(end));
    canvas.drawCircle(knob, 13.5, Paint()..color = RaymodColors.surface);
    canvas.drawCircle(knob, 10.5, Paint()..color = RaymodColors.primary);
  }

  @override
  bool shouldRepaint(covariant _ExpressiveGaugePainter old) =>
      old.progress != progress || old.blobColor != blobColor;
}

/// Nube con tres expresiones: feliz, sincronizando y triste
class _CloudStatePainter extends CustomPainter {
  final _CloudMood mood;
  const _CloudStatePainter({required this.mood});

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    final path = Path()
      ..addRRect(RRect.fromRectAndRadius(Rect.fromLTWH(w * 0.08, h * 0.42, w * 0.84, h * 0.48),
          const Radius.circular(14)))
      ..addOval(Rect.fromCircle(center: Offset(w * 0.30, h * 0.52), radius: h * 0.28))
      ..addOval(Rect.fromCircle(center: Offset(w * 0.54, h * 0.36), radius: h * 0.34))
      ..addOval(Rect.fromCircle(center: Offset(w * 0.74, h * 0.54), radius: h * 0.25));
    canvas.drawPath(
        path, Paint()..color = mood == _CloudMood.sad ? RaymodColors.outline : RaymodColors.primary);

    final ink = RaymodColors.onPrimary;
    final stroke = Paint()
      ..color = ink
      ..strokeWidth = 2.4
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;

    if (mood == _CloudMood.syncing) {
      final c = Offset(w * 0.52, h * 0.58), r = h * 0.17;
      canvas.drawArc(Rect.fromCircle(center: c, radius: r), -0.85 * math.pi, 0.75 * math.pi, false, stroke);
      canvas.drawArc(Rect.fromCircle(center: c, radius: r), 0.15 * math.pi, 0.75 * math.pi, false, stroke);
      return;
    }
    canvas.drawCircle(Offset(w * 0.42, h * 0.55), 2.0, Paint()..color = ink);
    canvas.drawCircle(Offset(w * 0.62, h * 0.55), 2.0, Paint()..color = ink);
    final mouth = Rect.fromCenter(
        center: Offset(w * 0.52, h * (mood == _CloudMood.happy ? 0.61 : 0.72)), width: w * 0.18, height: h * 0.16);
    canvas.drawArc(mouth, mood == _CloudMood.happy ? 0.15 * math.pi : 1.15 * math.pi, 0.7 * math.pi, false, stroke);
  }

  @override
  bool shouldRepaint(covariant _CloudStatePainter old) => old.mood != mood;
}
