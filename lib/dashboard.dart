import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';
import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'figma_home_view.dart';
import 'protocol.dart';

class TrendPoint {
  final double uptimeSec;
  final double audioScore;
  final double? vibMg;
  final int? motorMa;

  const TrendPoint({
    required this.uptimeSec,
    required this.audioScore,
    this.vibMg,
    this.motorMa,
  });
}

/// Controlador de telemetría en tiempo real (UDP 5005 STATUS y 5007 BEAM)
class TelemetryController {
  static const int beamBufferSize = RaymodConst.beamSamples * 4;
  static const int maxTrendPoints = 120;

  final Float32List beamBuffer = Float32List(beamBufferSize);
  int beamWriteIndex = 0;

  final ValueNotifier<int> waveformTick = ValueNotifier<int>(0);
  final ValueNotifier<double> beamDbfs = ValueNotifier<double>(-120.0);
  final ValueNotifier<int> lostBeamBlocks = ValueNotifier<int>(0);
  final ValueNotifier<StatusPacket?> latestStatus =
      ValueNotifier<StatusPacket?>(null);
  final ValueNotifier<List<TrendPoint>> trend =
      ValueNotifier<List<TrendPoint>>([]);

  final ValueNotifier<bool> statusLinkUp = ValueNotifier<bool>(false);
  final ValueNotifier<bool> beamLinkUp = ValueNotifier<bool>(false);
  final ValueNotifier<bool> demoMode = ValueNotifier<bool>(false);

  // Reactivos para actualizar umbral y apertura desde Settings en tiempo real
  final ValueNotifier<double> anomalyThreshold = ValueNotifier<double>(0.65);
  final ValueNotifier<double> focusWidthDeg = ValueNotifier<double>(60.0);
  double focusCenterDeg = 90.0;

  RawDatagramSocket? _sockStatus;
  RawDatagramSocket? _sockBeam;
  Timer? _renderTimer;
  Timer? _demoTimer;

  int? _lastBeamSeq;
  DateTime _lastStatusAt = DateTime.fromMillisecondsSinceEpoch(0);
  DateTime _lastBeamAt = DateTime.fromMillisecondsSinceEpoch(0);
  DateTime _lastTrendPush = DateTime.fromMillisecondsSinceEpoch(0);
  double _demoSeconds = 0.0;

  Future<void> start() async {
    _sockStatus = await _bindUdp(RaymodPorts.status, _handleStatusBytes);
    _sockBeam = await _bindUdp(RaymodPorts.beam, _handleBeamBytes);

    _renderTimer = Timer.periodic(const Duration(milliseconds: 33), (_) {
      final now = DateTime.now();
      if (!demoMode.value) {
        final stOk = now.difference(_lastStatusAt).inMilliseconds < 2000;
        final bmOk = now.difference(_lastBeamAt).inMilliseconds < 2000;
        if (statusLinkUp.value != stOk) statusLinkUp.value = stOk;
        if (beamLinkUp.value != bmOk) beamLinkUp.value = bmOk;
      }
      waveformTick.value++;
    });
  }

  Future<RawDatagramSocket?> _bindUdp(
    int port,
    void Function(Uint8List bytes) onBytes,
  ) async {
    try {
      final socket = await RawDatagramSocket.bind(
        InternetAddress.anyIPv4,
        port,
        reuseAddress: true,
        reusePort: true,
      );
      socket.broadcastEnabled = true;
      socket.listen((event) {
        if (event != RawSocketEvent.read) return;
        final dg = socket.receive();
        if (dg == null || demoMode.value) return;
        onBytes(dg.data);
      });
      return socket;
    } catch (e) {
      debugPrint('Error abriendo UDP $port: $e');
      return null;
    }
  }

  void _handleStatusBytes(Uint8List bytes) {
    final st = parseStatusPacket(bytes);
    if (st == null) return;

    final now = DateTime.now();
    _lastStatusAt = now;
    latestStatus.value = st;

    if (st.audioScore != null &&
        now.difference(_lastTrendPush).inMilliseconds >= 250) {
      _lastTrendPush = now;
      _pushTrendPoint(
        TrendPoint(
          uptimeSec: st.uptimeSec,
          audioScore: st.audioScore!,
          vibMg: st.vibMg?.toDouble(),
          motorMa: st.motorMa,
        ),
      );
    }
  }

  void _handleBeamBytes(Uint8List bytes) {
    final pkt = parseBeamPacket(bytes);
    if (pkt == null) return;

    if (_lastBeamSeq != null) {
      if (pkt.seq <= _lastBeamSeq! && pkt.seq >= _lastBeamSeq! - 8) {
        return;
      }
      if (pkt.seq > _lastBeamSeq! + 1) {
        lostBeamBlocks.value += (pkt.seq - _lastBeamSeq! - 1);
      }
    }
    _lastBeamSeq = pkt.seq;
    _lastBeamAt = DateTime.now();
    beamDbfs.value = pkt.dbfs;

    for (int i = 0; i < pkt.samples.length; i++) {
      beamBuffer[beamWriteIndex] = pkt.samples[i] / 32768.0;
      beamWriteIndex = (beamWriteIndex + 1) % beamBufferSize;
    }
  }

  void _pushTrendPoint(TrendPoint point) {
    final list = List<TrendPoint>.from(trend.value)..add(point);
    if (list.length > maxTrendPoints) list.removeAt(0);
    trend.value = list;
  }

  /// Simulador local: alterna entre Normal (99), Warning (52) y Critical (6)
  void toggleDemoMode(bool enabled) {
    demoMode.value = enabled;
    _demoTimer?.cancel();

    if (!enabled) {
      beamBuffer.fillRange(0, beamBufferSize, 0.0);
      trend.value = [];
      latestStatus.value = null;
      beamDbfs.value = -120.0;
      statusLinkUp.value = false;
      beamLinkUp.value = false;
      return;
    }

    statusLinkUp.value = true;
    beamLinkUp.value = true;
    final rng = math.Random();
    int tick = 0;

    _demoTimer = Timer.periodic(const Duration(milliseconds: 50), (_) {
      tick++;
      // Ciclo de 18 s: 0..6s Normal (99), 6..12s Warning (52), 12..18s Critical (6)
      final phase = _demoSeconds % 18;
      final AlertLevel level;
      final double baseScore;
      final double amp;

      if (phase < 6) {
        level = AlertLevel.normal;
        baseScore = 0.01;
        amp = 0.25;
      } else if (phase < 12) {
        level = AlertLevel.advertencia;
        baseScore = 0.48;
        amp = 0.48;
      } else {
        level = AlertLevel.anomalia;
        baseScore = 0.94;
        amp = 0.78;
      }

      double sumSq = 0.0;
      for (int i = 0; i < 128; i++) {
        final t = (beamWriteIndex + i) * 0.14;
        final wave = (math.sin(t) * amp +
                math.sin(t * 2.7) * (level != AlertLevel.normal ? 0.22 : 0.05) +
                (rng.nextDouble() - 0.5) * 0.06)
            .clamp(-1.0, 1.0);
        beamBuffer[beamWriteIndex] = wave;
        beamWriteIndex = (beamWriteIndex + 1) % beamBufferSize;
        sumSq += wave * wave;
      }

      final rms = math.sqrt(sumSq / 128.0);
      beamDbfs.value = rms > 0 ? 20.0 * (math.log(rms) / math.ln10) : -120.0;

      if (tick % 5 == 0) {
        _demoSeconds += 0.25;
        final score =
            (baseScore + (rng.nextDouble() - 0.5) * 0.02).clamp(0.0, 1.0);
        final vib = (level == AlertLevel.anomalia
                ? 195
                : level == AlertLevel.advertencia
                    ? 110
                    : 45) +
            rng.nextInt(12);
        final motor = (level == AlertLevel.anomalia
                ? 1520
                : level == AlertLevel.advertencia
                    ? 1150
                    : 860) +
            rng.nextInt(50);
        final doa = 90.0 + math.sin(_demoSeconds * 0.6) * 22.0;

        latestStatus.value = StatusPacket(
          level: level,
          rawFlags: RaymodConst.flagAudioOk |
              RaymodConst.flagDoaValid |
              RaymodConst.flagVibOk |
              RaymodConst.flagInaOk,
          doaDeg: doa,
          audioScore: score,
          vibMg: vib,
          motorMa: motor,
          ch2Ma: 310,
          ch3Ma: 140,
          busMv: 12150,
          uptimeSec: _demoSeconds,
        );

        _pushTrendPoint(
          TrendPoint(
            uptimeSec: _demoSeconds,
            audioScore: score,
            vibMg: vib.toDouble(),
            motorMa: motor,
          ),
        );
      }
    });
  }

  void resetLostCounter() => lostBeamBlocks.value = 0;

  void dispose() {
    _renderTimer?.cancel();
    _demoTimer?.cancel();
    _sockStatus?.close();
    _sockBeam?.close();
    waveformTick.dispose();
    beamDbfs.dispose();
    lostBeamBlocks.dispose();
    latestStatus.dispose();
    trend.dispose();
    statusLinkUp.dispose();
    beamLinkUp.dispose();
    demoMode.dispose();
    anomalyThreshold.dispose();
    focusWidthDeg.dispose();
  }
}

/// Pantalla de gráficas detalladas con el mismo tema visual de Figma
class TelemetryDashboard extends StatefulWidget {
  final TelemetryController controller;
  final VoidCallback? onBackToHome;

  const TelemetryDashboard({
    super.key,
    required this.controller,
    this.onBackToHome,
  });

  @override
  State<TelemetryDashboard> createState() => _TelemetryDashboardState();
}

class _TelemetryDashboardState extends State<TelemetryDashboard> {
  TelemetryController get _controller => widget.controller;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: RaymodFigmaColors.background,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 36, vertical: 24),
          child: Column(
            children: [
              // Barra superior
              Row(
                children: [
                  if (widget.onBackToHome != null) ...[
                    Material(
                      color: Colors.white,
                      shape: const CircleBorder(),
                      child: InkWell(
                        customBorder: const CircleBorder(),
                        onTap: widget.onBackToHome,
                        child: const SizedBox(
                          width: 46,
                          height: 46,
                          child: Icon(
                            Icons.arrow_back_rounded,
                            color: RaymodFigmaColors.inkDark,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 16),
                  ],
                  const Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'RAI-MOD · DSP & Telemetría',
                        style: TextStyle(
                          color: Colors.white,
                          fontSize: 24,
                          fontWeight: FontWeight.w800,
                          height: 1.1,
                        ),
                      ),
                      Text(
                        'NUCLEO-H745ZI-Q — Señales en tiempo real',
                        style: TextStyle(color: Colors.white70, fontSize: 12),
                      ),
                    ],
                  ),
                  const Spacer(),
                  _UdpStatusPill(
                    label: 'UDP 5005',
                    listenable: _controller.statusLinkUp,
                  ),
                  const SizedBox(width: 10),
                  _UdpStatusPill(
                    label: 'UDP 5007',
                    listenable: _controller.beamLinkUp,
                  ),
                  const SizedBox(width: 14),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(24),
                    ),
                    child: ValueListenableBuilder<bool>(
                      valueListenable: _controller.demoMode,
                      builder: (_, isDemo, __) => Row(
                        children: [
                          const Text(
                            'Simulador UI',
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          const SizedBox(width: 6),
                          Switch(
                            value: isDemo,
                            activeTrackColor: RaymodFigmaColors.statusNormal,
                            onChanged: _controller.toggleDemoMode,
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),

              // Fila superior: Osciloscopio del haz (2/3) + Radar DOA (1/3)
              Expanded(
                flex: 5,
                child: Row(
                  children: [
                    Expanded(
                      flex: 2,
                      child: _BeamWaveformCard(controller: _controller),
                    ),
                    const SizedBox(width: 18),
                    Expanded(
                      flex: 1,
                      child: _DoaRadarCard(controller: _controller),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 18),

              // Fila inferior: Tendencia de score AE, vibración y corriente
              Expanded(
                flex: 5,
                child: _AnomalyTrendCard(controller: _controller),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _UdpStatusPill extends StatelessWidget {
  final String label;
  final ValueNotifier<bool> listenable;

  const _UdpStatusPill({required this.label, required this.listenable});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<bool>(
      valueListenable: listenable,
      builder: (_, up, __) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
        decoration: BoxDecoration(
          color: up
              ? RaymodFigmaColors.statusNormal
              : Colors.white.withValues(alpha: 0.14),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          children: [
            Icon(
              Icons.circle,
              size: 9,
              color: up ? Colors.white : const Color(0xFFFF7B72),
            ),
            const SizedBox(width: 7),
            Text(
              label,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 13,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Contenedor redondeado unificado para todas las gráficas
class _FigmaGraphCard extends StatelessWidget {
  final Widget child;
  const _FigmaGraphCard({required this.child});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: RaymodFigmaColors.cardSurface,
        borderRadius: BorderRadius.circular(28),
        border: Border.all(
          color: Colors.white.withValues(alpha: 0.12),
          width: 1,
        ),
      ),
      child: child,
    );
  }
}

/// 1. Osciloscopio del haz filtrado (UDP 5007)
class _BeamWaveformCard extends StatelessWidget {
  final TelemetryController controller;
  const _BeamWaveformCard({required this.controller});

  @override
  Widget build(BuildContext context) {
    return _FigmaGraphCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Row(
                children: [
                  Icon(
                    Icons.graphic_eq_rounded,
                    color: RaymodFigmaColors.cloudBlue,
                    size: 20,
                  ),
                  SizedBox(width: 8),
                  Text(
                    'Haz filtrado (Beamforming 16 kHz)',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
              ValueListenableBuilder<double>(
                valueListenable: controller.beamDbfs,
                builder: (_, dbfs, __) => ValueListenableBuilder<int>(
                  valueListenable: controller.lostBeamBlocks,
                  builder: (_, lost, __) => Text(
                    '${dbfs.toStringAsFixed(1)} dBFS · $lost perdidos',
                    style: const TextStyle(
                      color: Colors.white70,
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Expanded(
            child: RepaintBoundary(
              child: ValueListenableBuilder<int>(
                valueListenable: controller.waveformTick,
                builder: (_, __, ___) => CustomPaint(
                  size: Size.infinite,
                  painter: _WaveformPainter(
                    buffer: controller.beamBuffer,
                    writeIndex: controller.beamWriteIndex,
                    waveColor: RaymodFigmaColors.cloudBlue,
                    gridColor: Colors.white.withValues(alpha: 0.12),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _WaveformPainter extends CustomPainter {
  final Float32List buffer;
  final int writeIndex;
  final Color waveColor;
  final Color gridColor;

  _WaveformPainter({
    required this.buffer,
    required this.writeIndex,
    required this.waveColor,
    required this.gridColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final gridPaint = Paint()
      ..color = gridColor
      ..strokeWidth = 1;

    final midY = size.height / 2;
    for (final ratio in [0.25, 0.5, 0.75]) {
      final y = size.height * ratio;
      canvas.drawLine(Offset(0, y), Offset(size.width, y), gridPaint);
    }

    final wavePaint = Paint()
      ..color = waveColor
      ..strokeWidth = 2.0
      ..style = PaintingStyle.stroke;

    final path = Path();
    final len = buffer.length;
    final stepX = size.width / (len - 1);

    for (int i = 0; i < len; i++) {
      final idx = (writeIndex + i) % len;
      final x = i * stepX;
      final y = midY - (buffer[idx].clamp(-1.0, 1.0) * (midY * 0.9));
      if (i == 0) {
        path.moveTo(x, y);
      } else {
        path.lineTo(x, y);
      }
    }
    canvas.drawPath(path, wavePaint);
  }

  @override
  bool shouldRepaint(covariant _WaveformPainter oldDelegate) => true;
}

/// 2. Radar polar DOA con la paleta Figma
class _DoaRadarCard extends StatelessWidget {
  final TelemetryController controller;
  const _DoaRadarCard({required this.controller});

  @override
  Widget build(BuildContext context) {
    return _FigmaGraphCard(
      child: ValueListenableBuilder<StatusPacket?>(
        valueListenable: controller.latestStatus,
        builder: (_, status, __) => ValueListenableBuilder<double>(
          valueListenable: controller.focusWidthDeg,
          builder: (_, widthDeg, __) {
            final angle = status?.doaDeg;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'DOA',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    Text(
                      angle != null
                          ? '${angle.toStringAsFixed(1)}°'
                          : 'Sin fuente',
                      style: TextStyle(
                        color: angle != null
                            ? RaymodFigmaColors.cloudBlue
                            : Colors.white60,
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Expanded(
                  child: RepaintBoundary(
                    child: CustomPaint(
                      size: Size.infinite,
                      painter: _DoaRadarPainter(
                        doaDeg: angle,
                        focusCenterDeg: controller.focusCenterDeg,
                        focusWidthDeg: widthDeg,
                        accentColor: RaymodFigmaColors.statusNormal,
                        needleColor: Colors.white,
                        gridColor: RaymodFigmaColors.ringTrack,
                        textColor: Colors.white70,
                      ),
                    ),
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _DoaRadarPainter extends CustomPainter {
  final double? doaDeg;
  final double focusCenterDeg;
  final double focusWidthDeg;
  final Color accentColor;
  final Color needleColor;
  final Color gridColor;
  final Color textColor;

  _DoaRadarPainter({
    required this.doaDeg,
    required this.focusCenterDeg,
    required this.focusWidthDeg,
    required this.accentColor,
    required this.needleColor,
    required this.gridColor,
    required this.textColor,
  });

  double _firmwareDegToRad(double deg) => math.pi + (deg * math.pi / 180.0);

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = (math.min(size.width, size.height) / 2) - 24;
    if (radius <= 0) return;

    final gridPaint = Paint()
      ..color = gridColor.withValues(alpha: 0.65)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.2;

    for (final factor in [0.33, 0.66, 1.0]) {
      canvas.drawCircle(center, radius * factor, gridPaint);
    }
    canvas.drawLine(
      Offset(center.dx - radius, center.dy),
      Offset(center.dx + radius, center.dy),
      gridPaint,
    );
    canvas.drawLine(
      Offset(center.dx, center.dy - radius),
      Offset(center.dx, center.dy + radius),
      gridPaint,
    );

    final arcPaint = Paint()
      ..color = accentColor.withValues(alpha: 0.32)
      ..style = PaintingStyle.fill;
    final startRad = _firmwareDegToRad(focusCenterDeg - focusWidthDeg / 2);
    final sweepRad = focusWidthDeg * math.pi / 180.0;
    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      startRad,
      sweepRad,
      true,
      arcPaint,
    );

    if (doaDeg != null) {
      final doaRad = _firmwareDegToRad(doaDeg!);
      final tip = Offset(
        center.dx + radius * math.cos(doaRad),
        center.dy + radius * math.sin(doaRad),
      );
      final arrowPaint = Paint()
        ..color = needleColor
        ..strokeWidth = 3
        ..strokeCap = StrokeCap.round;
      canvas.drawLine(center, tip, arrowPaint);
      canvas.drawCircle(tip, 5.5, Paint()..color = RaymodFigmaColors.cloudBlue);
    }

    _drawLabel(canvas, '90° Frente', Offset(center.dx, center.dy - radius - 12));
    _drawLabel(canvas, '270° Atrás', Offset(center.dx, center.dy + radius + 12));
    _drawLabel(canvas, '0°', Offset(center.dx - radius - 14, center.dy));
    _drawLabel(canvas, '180°', Offset(center.dx + radius + 16, center.dy));
  }

  void _drawLabel(Canvas canvas, String text, Offset pos) {
    final tp = TextPainter(
      text: TextSpan(
        text: text,
        style: TextStyle(color: textColor, fontSize: 11),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, Offset(pos.dx - tp.width / 2, pos.dy - tp.height / 2));
  }

  @override
  bool shouldRepaint(covariant _DoaRadarPainter oldDelegate) =>
      oldDelegate.doaDeg != doaDeg ||
      oldDelegate.focusCenterDeg != focusCenterDeg ||
      oldDelegate.focusWidthDeg != focusWidthDeg;
}

/// 3. Gráfica de tendencia del Autoencoder y tarjetas de sensores
class _AnomalyTrendCard extends StatelessWidget {
  final TelemetryController controller;
  const _AnomalyTrendCard({required this.controller});

  Color _levelColor(AlertLevel? level) {
    switch (level) {
      case AlertLevel.normal:
        return RaymodFigmaColors.statusNormal;
      case AlertLevel.advertencia:
        return RaymodFigmaColors.statusWarning;
      case AlertLevel.anomalia:
      case AlertLevel.falla:
        return RaymodFigmaColors.statusCritical;
      case null:
        return RaymodFigmaColors.statusDisconnected;
    }
  }

  @override
  Widget build(BuildContext context) {
    return _FigmaGraphCard(
      child: ValueListenableBuilder<StatusPacket?>(
        valueListenable: controller.latestStatus,
        builder: (_, status, __) => ValueListenableBuilder<List<TrendPoint>>(
          valueListenable: controller.trend,
          builder: (_, points, __) => ValueListenableBuilder<double>(
            valueListenable: controller.anomalyThreshold,
            builder: (_, threshold, __) {
              final score = status?.audioScore;
              final isAlert = (score != null && score >= threshold) ||
                  status?.level == AlertLevel.anomalia ||
                  status?.level == AlertLevel.falla;
              final isWarning = status?.level == AlertLevel.advertencia;

              final motorText = status?.motorMa != null
                  ? '${status!.motorMa} mA (${status.busVolts?.toStringAsFixed(2) ?? '--'} V)'
                  : '--';

              final lineColor = isAlert
                  ? const Color(0xFFFF7B72)
                  : isWarning
                      ? RaymodFigmaColors.statusWarning
                      : RaymodFigmaColors.cloudBlue;

              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Text(
                        'Score de anomalía (Autoencoder)',
                        style: TextStyle(
                          color: Colors.white,
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 4,
                        ),
                        decoration: BoxDecoration(
                          color: _levelColor(status?.level),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Text(
                          status?.level.label ?? 'DISCONNECTED',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                      const Spacer(),
                      _MetricPill(
                        label: 'Score AE',
                        value: score?.toStringAsFixed(3) ?? '--',
                        highlight: isAlert,
                      ),
                      const SizedBox(width: 10),
                      _MetricPill(
                        label: 'Vibración',
                        value: status?.vibMg != null
                            ? '${status!.vibMg} mg'
                            : '--',
                      ),
                      const SizedBox(width: 10),
                      _MetricPill(
                        label: 'Motor',
                        value: motorText,
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  Expanded(
                    child: LineChart(
                      duration: const Duration(milliseconds: 120),
                      LineChartData(
                        minY: 0,
                        maxY: 1.2,
                        gridData: FlGridData(
                          show: true,
                          drawVerticalLine: false,
                          horizontalInterval: 0.25,
                          getDrawingHorizontalLine: (_) => FlLine(
                            color: Colors.white.withValues(alpha: 0.12),
                            strokeWidth: 1,
                          ),
                        ),
                        titlesData: FlTitlesData(
                          topTitles: const AxisTitles(
                            sideTitles: SideTitles(showTitles: false),
                          ),
                          rightTitles: const AxisTitles(
                            sideTitles: SideTitles(showTitles: false),
                          ),
                          leftTitles: AxisTitles(
                            sideTitles: SideTitles(
                              showTitles: true,
                              reservedSize: 34,
                              getTitlesWidget: (val, _) => Text(
                                val.toStringAsFixed(1),
                                style: const TextStyle(
                                  color: Colors.white60,
                                  fontSize: 11,
                                ),
                              ),
                            ),
                          ),
                          bottomTitles: AxisTitles(
                            sideTitles: SideTitles(
                              showTitles: true,
                              reservedSize: 24,
                              getTitlesWidget: (val, _) => Text(
                                '${val.toInt()}s',
                                style: const TextStyle(
                                  color: Colors.white60,
                                  fontSize: 11,
                                ),
                              ),
                            ),
                          ),
                        ),
                        borderData: FlBorderData(show: false),
                        extraLinesData: ExtraLinesData(
                          horizontalLines: [
                            HorizontalLine(
                              y: threshold,
                              color: const Color(0xFFFF7B72),
                              strokeWidth: 1.5,
                              dashArray: [6, 4],
                              label: HorizontalLineLabel(
                                show: true,
                                alignment: Alignment.topRight,
                                style: const TextStyle(
                                  color: Color(0xFFFF7B72),
                                  fontSize: 11,
                                  fontWeight: FontWeight.w600,
                                ),
                                labelResolver: (_) =>
                                    'Umbral (${threshold.toStringAsFixed(2)})',
                              ),
                            ),
                          ],
                        ),
                        lineBarsData: [
                          LineChartBarData(
                            spots: points
                                .map((p) => FlSpot(p.uptimeSec, p.audioScore))
                                .toList(),
                            isCurved: true,
                            color: lineColor,
                            barWidth: 2.8,
                            dotData: const FlDotData(show: false),
                            belowBarData: BarAreaData(
                              show: true,
                              color: lineColor.withValues(alpha: 0.18),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

class _MetricPill extends StatelessWidget {
  final String label;
  final String value;
  final bool highlight;

  const _MetricPill({
    required this.label,
    required this.value,
    this.highlight = false,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
      decoration: BoxDecoration(
        color: highlight
            ? RaymodFigmaColors.statusCritical
            : Colors.white.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        children: [
          Text(
            '$label: ',
            style: const TextStyle(color: Colors.white70, fontSize: 12),
          ),
          Text(
            value,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 13,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}