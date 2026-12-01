import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'dashboard.dart';
import 'protocol.dart';

/// Paleta exacta de tus variantes en Figma
class RaymodFigmaColors {
  static const Color background = Color(0xFF4A5168);
  static const Color cardSurface = Color(0xFF3E4458);
  static const Color ringTrack = Color(0xFF83889C);
  static const Color ringKnobBorder = Color(0xFF393F52);

  // Colores de estado de la píldora superior
  static const Color statusNormal = Color(0xFF5592BE);
  static const Color statusWarning = Color(0xFFD5A143);
  static const Color statusCritical = Color(0xFF9E3434);
  static const Color statusDisconnected = Color(0xFF76767B);

  static const Color cloudBlue = Color(0xFFB4CEED);
  static const Color cardWhite = Color(0xFFFFFFFF);
  static const Color modalSurface = Color(0xFFDDD5E5);
  static const Color inkDark = Color(0xFF1E222D);
  static const Color barTrack = Color(0x3DFFFFFF);
}

enum _ActiveModal { about, settings }

enum _CloudMood { happy, syncing, sad }

enum RaymodUiState {
  disconnected,
  syncing,
  ethernetConnected,
  normal,
  warning,
  critical,
}

/// Pantalla principal con todos los estados y variantes de tu diseño en Figma
class RaymodFigmaScreen extends StatefulWidget {
  final TelemetryController controller;
  final VoidCallback? onOpenDetailedCharts;

  const RaymodFigmaScreen({
    super.key,
    required this.controller,
    this.onOpenDetailedCharts,
  });

  @override
  State<RaymodFigmaScreen> createState() => _RaymodFigmaScreenState();
}

class _RaymodFigmaScreenState extends State<RaymodFigmaScreen> {
  _ActiveModal? _modal;

  void _toggleModal(_ActiveModal target) {
    setState(() {
      _modal = (_modal == target) ? null : target;
    });
  }

  void _closeModal() {
    if (_modal != null) {
      setState(() => _modal = null);
    }
  }

  RaymodUiState _resolveUiState({
    required StatusPacket? status,
    required bool statusUp,
    required bool beamUp,
  }) {
    if (!statusUp && !beamUp && status == null) {
      return RaymodUiState.disconnected;
    }
    if (status == null) {
      return RaymodUiState.syncing;
    }
    if (status.audioScore == null &&
        status.vibMg == null &&
        status.motorMa == null) {
      return RaymodUiState.ethernetConnected;
    }
    switch (status.level) {
      case AlertLevel.normal:
        return RaymodUiState.normal;
      case AlertLevel.advertencia:
        return RaymodUiState.warning;
      case AlertLevel.anomalia:
      case AlertLevel.falla:
        return RaymodUiState.critical;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: RaymodFigmaColors.background,
      body: ValueListenableBuilder<StatusPacket?>(
        valueListenable: widget.controller.latestStatus,
        builder: (_, status, __) => ValueListenableBuilder<bool>(
          valueListenable: widget.controller.statusLinkUp,
          builder: (_, statusUp, __) => ValueListenableBuilder<bool>(
            valueListenable: widget.controller.beamLinkUp,
            builder: (_, beamUp, __) {
              final uiState = _resolveUiState(
                status: status,
                statusUp: statusUp,
                beamUp: beamUp,
              );

              return Stack(
                children: [
                  SafeArea(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 36,
                        vertical: 28,
                      ),
                      child: Column(
                        children: [
                          _FigmaTopBar(
                            uiState: uiState,
                            activeModal: _modal,
                            onHomeTap: _closeModal,
                            onChartsTap: () {
                              _closeModal();
                              widget.onOpenDetailedCharts?.call();
                            },
                            onAboutTap: () => _toggleModal(_ActiveModal.about),
                            onSettingsTap: () =>
                                _toggleModal(_ActiveModal.settings),
                          ),
                          const SizedBox(height: 24),
                          Expanded(
                            child: _FigmaMainDashboard(
                              controller: widget.controller,
                              status: status,
                              uiState: uiState,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),

                  // Capa flotante: Scrim oscuro + Modal centrado (About / Settings)
                  if (_modal != null) ...[
                    Positioned.fill(
                      child: GestureDetector(
                        onTap: _closeModal,
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 180),
                          color: Colors.black.withValues(alpha: 0.42),
                        ),
                      ),
                    ),
                    Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: _FigmaModalContainer(
                          title: _modal == _ActiveModal.about
                              ? 'About'
                              : 'Settings',
                          onClose: _closeModal,
                          child: _modal == _ActiveModal.about
                              ? _AboutModalContent(
                                  controller: widget.controller,
                                )
                              : _SettingsModalContent(
                                  controller: widget.controller,
                                ),
                        ),
                      ),
                    ),
                  ],
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

/// Barra superior: Marca, píldora de estado con sus 5 variantes y 4 botones circulares
class _FigmaTopBar extends StatelessWidget {
  final RaymodUiState uiState;
  final _ActiveModal? activeModal;
  final VoidCallback onHomeTap;
  final VoidCallback onChartsTap;
  final VoidCallback onAboutTap;
  final VoidCallback onSettingsTap;

  const _FigmaTopBar({
    required this.uiState,
    required this.activeModal,
    required this.onHomeTap,
    required this.onChartsTap,
    required this.onAboutTap,
    required this.onSettingsTap,
  });

  (String, IconData?, Color, Color) _pillStyle(RaymodUiState state) {
    switch (state) {
      case RaymodUiState.normal:
        return (
          'Normal',
          Icons.check_rounded,
          RaymodFigmaColors.statusNormal,
          Colors.white,
        );
      case RaymodUiState.warning:
        return (
          'Warning',
          Icons.warning_amber_rounded,
          RaymodFigmaColors.statusWarning,
          Colors.white,
        );
      case RaymodUiState.critical:
        return (
          'Critical',
          Icons.close_rounded,
          RaymodFigmaColors.statusCritical,
          Colors.white,
        );
      case RaymodUiState.disconnected:
        return (
          'Disconnected',
          Icons.sentiment_dissatisfied_outlined,
          RaymodFigmaColors.statusDisconnected,
          Colors.white,
        );
      case RaymodUiState.syncing:
        return (
          'estado actual',
          null,
          RaymodFigmaColors.cardWhite,
          RaymodFigmaColors.inkDark,
        );
      case RaymodUiState.ethernetConnected:
        return (
          'Normal',
          Icons.check_rounded,
          RaymodFigmaColors.statusNormal,
          Colors.white,
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final (label, icon, bgColor, fgColor) = _pillStyle(uiState);

    return Row(
      children: [
        const Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'RAI-MOD',
              style: TextStyle(
                color: Colors.white,
                fontSize: 30,
                fontWeight: FontWeight.w800,
                letterSpacing: 0.5,
                height: 1.05,
              ),
            ),
            SizedBox(height: 2),
            Text(
              'AI anomalies detector',
              style: TextStyle(
                color: Colors.white70,
                fontSize: 11,
                fontWeight: FontWeight.w400,
              ),
            ),
          ],
        ),
        const Spacer(),

        // Píldora central de estado
        AnimatedContainer(
          duration: const Duration(milliseconds: 240),
          width: 320,
          height: 48,
          decoration: BoxDecoration(
            color: bgColor,
            borderRadius: BorderRadius.circular(24),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (icon != null) ...[
                Icon(icon, color: fgColor, size: 22),
                const SizedBox(width: 10),
              ],
              Text(
                label,
                style: TextStyle(
                  color: fgColor,
                  fontSize: 18,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ],
          ),
        ),
        const Spacer(),

        // 4 botones circulares con variante activa (blanca) e inactiva (translúcida)
        Row(
          children: [
            _CircleActionButton(
              icon: Icons.home_outlined,
              tooltip: 'Vista principal',
              selected: activeModal == null,
              onTap: onHomeTap,
            ),
            const SizedBox(width: 10),
            _CircleActionButton(
              icon: Icons.edit_square,
              tooltip: 'Gráficas en vivo y osciloscopio',
              selected: false,
              onTap: onChartsTap,
            ),
            const SizedBox(width: 10),
            _CircleActionButton(
              icon: Icons.info_outline,
              tooltip: 'About y diagnóstico',
              selected: activeModal == _ActiveModal.about,
              onTap: onAboutTap,
            ),
            const SizedBox(width: 10),
            _CircleActionButton(
              icon: Icons.settings_outlined,
              tooltip: 'Settings',
              selected: activeModal == _ActiveModal.settings,
              onTap: onSettingsTap,
            ),
          ],
        ),
      ],
    );
  }
}

class _CircleActionButton extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final bool selected;
  final VoidCallback onTap;

  const _CircleActionButton({
    required this.icon,
    required this.tooltip,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: Material(
        color: selected
            ? Colors.white
            : Colors.white.withValues(alpha: 0.16),
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          child: SizedBox(
            width: 48,
            height: 48,
            child: Icon(
              icon,
              color: RaymodFigmaColors.inkDark,
              size: 22,
            ),
          ),
        ),
      ),
    );
  }
}

/// Cuerpo principal: Medidor radial con arco + nodo viajero (izq) y métricas (der)
class _FigmaMainDashboard extends StatelessWidget {
  final TelemetryController controller;
  final StatusPacket? status;
  final RaymodUiState uiState;

  const _FigmaMainDashboard({
    required this.controller,
    required this.status,
    required this.uiState,
  });

  int _computeSummaryScore() {
    if (uiState == RaymodUiState.disconnected ||
        uiState == RaymodUiState.syncing ||
        status == null) {
      return 0;
    }
    if (status!.audioScore == null) {
      return 100;
    }
    final normalized = (1.0 - status!.audioScore!).clamp(0.0, 1.0);
    return (normalized * 100).round();
  }

  @override
  Widget build(BuildContext context) {
    final summaryValue = _computeSummaryScore();
    final audioVal = status?.audioScore;
    final vibVal = status?.vibMg;
    final currentVal = status?.motorMa;

    final audioProgress =
        audioVal == null ? 0.0 : (audioVal / 1.0).clamp(0.04, 1.0);
    final vibProgress =
        vibVal == null ? 0.0 : (vibVal / 250.0).clamp(0.04, 1.0);
    final currentProgress =
        currentVal == null ? 0.0 : (currentVal.abs() / 2000.0).clamp(0.04, 1.0);

    return Row(
      children: [
        // Columna izquierda: Medidor lobulado (0, 6, 99, 100) + etiqueta "aperture"
        Expanded(
          flex: 11,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Expanded(
                child: Center(
                  child: AspectRatio(
                    aspectRatio: 1,
                    child: Padding(
                      padding: const EdgeInsets.all(8),
                      child: CustomPaint(
                        painter: _ExpressiveGaugePainter(
                          progress: summaryValue / 100.0,
                          blobColor: RaymodFigmaColors.statusNormal,
                        ),
                        child: Center(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                '$summaryValue',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 82,
                                  fontWeight: FontWeight.w800,
                                  height: 1.0,
                                ),
                              ),
                              const SizedBox(height: 6),
                              const Text(
                                'Summary',
                                style: TextStyle(
                                  color: Colors.white,
                                  fontSize: 18,
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 6),
              ValueListenableBuilder<double>(
                valueListenable: controller.focusWidthDeg,
                builder: (_, widthDeg, __) => Text(
                  'aperture · ${widthDeg.round()}°',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 18,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.4,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 40),

        // Columna derecha: Tarjeta Component/Summary State + 3 barras de sensores
        Expanded(
          flex: 9,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _ComponentStateCard(uiState: uiState, status: status),
              const SizedBox(height: 28),
              _SensorMetricBar(
                icon: Icons.music_note_rounded,
                label: 'Audio (error AE)',
                valueText: audioVal != null
                    ? audioVal.toStringAsFixed(3)
                    : 'sin dato',
                progress: audioProgress,
              ),
              const SizedBox(height: 24),
              _SensorMetricBar(
                icon: Icons.wifi_rounded,
                label: 'Vibration (RMS)',
                valueText: vibVal != null ? '$vibVal mg' : 'sin dato',
                progress: vibProgress,
              ),
              const SizedBox(height: 24),
              _SensorMetricBar(
                icon: Icons.star_rounded,
                label: 'Motor current',
                valueText: currentVal != null
                    ? '$currentVal mA (${status!.busVolts?.toStringAsFixed(1) ?? '--'} V)'
                    : 'sin dato',
                progress: currentProgress,
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// Tarjeta blanca con las 4 variantes de nube
class _ComponentStateCard extends StatelessWidget {
  final RaymodUiState uiState;
  final StatusPacket? status;

  const _ComponentStateCard({
    required this.uiState,
    required this.status,
  });

  (_CloudMood, String, String) _cardData() {
    switch (uiState) {
      case RaymodUiState.disconnected:
        return (
          _CloudMood.sad,
          'Component State',
          'Connection failed',
        );
      case RaymodUiState.syncing:
        return (
          _CloudMood.syncing,
          'Component State',
          'Syncing...',
        );
      case RaymodUiState.ethernetConnected:
        return (
          _CloudMood.happy,
          'Component State',
          'Ethernet connected',
        );
      case RaymodUiState.normal:
      case RaymodUiState.warning:
      case RaymodUiState.critical:
        final doa = status?.doaDeg != null
            ? 'DOA ${status!.doaDeg!.toStringAsFixed(0)}°'
            : 'Summary';
        return (
          _CloudMood.happy,
          'Summary State',
          doa,
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final (mood, title, subtitle) = _cardData();

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 18),
      decoration: BoxDecoration(
        color: RaymodFigmaColors.cardWhite,
        borderRadius: BorderRadius.circular(40),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 58,
            height: 44,
            child: CustomPaint(painter: _CloudStatePainter(mood: mood)),
          ),
          const SizedBox(width: 18),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    color: RaymodFigmaColors.inkDark,
                    fontSize: 19,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: RaymodFigmaColors.inkDark,
                    fontSize: 14,
                    fontWeight: FontWeight.w400,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Fila de métrica con barra blanca
class _SensorMetricBar extends StatelessWidget {
  final IconData icon;
  final String label;
  final String valueText;
  final double progress;

  const _SensorMetricBar({
    required this.icon,
    required this.label,
    required this.valueText,
    required this.progress,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(icon, color: RaymodFigmaColors.statusNormal, size: 22),
            const SizedBox(width: 10),
            Text(
              label,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 16,
                fontWeight: FontWeight.w400,
              ),
            ),
          ],
        ),
        const SizedBox(height: 6),
        Text(
          valueText,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 22,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 10),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: SizedBox(
            height: 11,
            child: Stack(
              children: [
                Container(color: RaymodFigmaColors.barTrack),
                FractionallySizedBox(
                  widthFactor: progress.clamp(0.0, 1.0),
                  child: Container(
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// Contenedor flotante estilizado como el modal de Figma (fondo lavanda + botón X)
class _FigmaModalContainer extends StatelessWidget {
  final String title;
  final VoidCallback onClose;
  final Widget child;

  const _FigmaModalContainer({
    required this.title,
    required this.onClose,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: RaymodFigmaColors.modalSurface,
      elevation: 18,
      shadowColor: Colors.black.withValues(alpha: 0.45),
      borderRadius: BorderRadius.circular(28),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 560, minWidth: 440),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(32, 26, 24, 30),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      color: RaymodFigmaColors.inkDark,
                      fontSize: 26,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const Spacer(),
                  IconButton(
                    icon: const Icon(
                      Icons.close_rounded,
                      color: RaymodFigmaColors.inkDark,
                      size: 26,
                    ),
                    tooltip: 'Cerrar',
                    onPressed: onClose,
                  ),
                ],
              ),
              const SizedBox(height: 18),
              child,
            ],
          ),
        ),
      ),
    );
  }
}

/// Contenido del modal About
class _AboutModalContent extends StatelessWidget {
  final TelemetryController controller;
  const _AboutModalContent({required this.controller});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<StatusPacket?>(
      valueListenable: controller.latestStatus,
      builder: (_, st, __) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'RAI-MOD — Detector embebido de anomalías acústicas y de vibración en NUCLEO-H745ZI-Q (arreglo de 4 micrófonos, beamforming SRP-PHAT y autoencoder a 16 kHz).',
            style: TextStyle(
              color: RaymodFigmaColors.inkDark,
              fontSize: 15,
              height: 1.45,
            ),
          ),
          const SizedBox(height: 20),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              ValueListenableBuilder<bool>(
                valueListenable: controller.statusLinkUp,
                builder: (_, up, __) => _ModalChip(
                  label: 'UDP 5005 (Status)',
                  value: up ? 'Activo' : 'Sin señal',
                  active: up,
                ),
              ),
              ValueListenableBuilder<bool>(
                valueListenable: controller.beamLinkUp,
                builder: (_, up, __) => _ModalChip(
                  label: 'UDP 5007 (Haz 16 kHz)',
                  value: up ? 'Activo' : 'Sin señal',
                  active: up,
                ),
              ),
              _ModalChip(
                label: 'CH1 Motor',
                value: st?.motorMa != null ? '${st!.motorMa} mA' : '--',
              ),
              _ModalChip(
                label: 'CH2 5V / CH3 3.3V',
                value: st?.ch2Ma != null
                    ? '${st!.ch2Ma} / ${st.ch3Ma} mA'
                    : '--',
              ),
              _ModalChip(
                label: 'Voltaje Bus',
                value: st?.busVolts != null
                    ? '${st!.busVolts!.toStringAsFixed(2)} V'
                    : '--',
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _ModalChip extends StatelessWidget {
  final String label;
  final String value;
  final bool? active;

  const _ModalChip({
    required this.label,
    required this.value,
    this.active,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.72),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (active != null) ...[
            Icon(
              Icons.circle,
              size: 9,
              color: active! ? Colors.green.shade700 : Colors.red.shade700,
            ),
            const SizedBox(width: 6),
          ],
          Text(
            '$label: ',
            style: const TextStyle(
              color: RaymodFigmaColors.inkDark,
              fontSize: 13,
            ),
          ),
          Text(
            value,
            style: const TextStyle(
              color: RaymodFigmaColors.inkDark,
              fontSize: 13,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}

/// Contenido del modal Settings (con Material para soportar SwitchListTile sin errores)
class _SettingsModalContent extends StatelessWidget {
  final TelemetryController controller;
  const _SettingsModalContent({required this.controller});

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Material(
          color: Colors.white.withValues(alpha: 0.72),
          borderRadius: BorderRadius.circular(18),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
            child: ValueListenableBuilder<bool>(
              valueListenable: controller.demoMode,
              builder: (_, isDemo, __) => SwitchListTile(
                contentPadding: EdgeInsets.zero,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(18),
                ),
                activeTrackColor: RaymodFigmaColors.statusNormal,
                title: const Text(
                  'Simulador UI (ciclo de estados)',
                  style: TextStyle(
                    color: RaymodFigmaColors.inkDark,
                    fontWeight: FontWeight.w700,
                    fontSize: 15,
                  ),
                ),
                subtitle: const Text(
                  'Prueba Normal, Warning y Critical sin placa',
                  style: TextStyle(color: Colors.black54, fontSize: 13),
                ),
                value: isDemo,
                onChanged: controller.toggleDemoMode,
              ),
            ),
          ),
        ),
        const SizedBox(height: 18),

        ValueListenableBuilder<double>(
          valueListenable: controller.anomalyThreshold,
          builder: (_, threshold, __) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'Umbral de anomalía (Score AE)',
                    style: TextStyle(
                      color: RaymodFigmaColors.inkDark,
                      fontWeight: FontWeight.w600,
                      fontSize: 14,
                    ),
                  ),
                  Text(
                    threshold.toStringAsFixed(2),
                    style: const TextStyle(
                      color: RaymodFigmaColors.inkDark,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
              Slider(
                value: threshold,
                min: 0.20,
                max: 1.00,
                divisions: 16,
                activeColor: RaymodFigmaColors.statusNormal,
                onChanged: (v) => controller.anomalyThreshold.value = v,
              ),
            ],
          ),
        ),

        ValueListenableBuilder<double>(
          valueListenable: controller.focusWidthDeg,
          builder: (_, aperture, __) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'Aperture (ancho del haz DOA)',
                    style: TextStyle(
                      color: RaymodFigmaColors.inkDark,
                      fontWeight: FontWeight.w600,
                      fontSize: 14,
                    ),
                  ),
                  Text(
                    '${aperture.round()}°',
                    style: const TextStyle(
                      color: RaymodFigmaColors.inkDark,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
              Slider(
                value: aperture,
                min: 20,
                max: 140,
                divisions: 12,
                activeColor: RaymodFigmaColors.statusNormal,
                onChanged: (v) => controller.focusWidthDeg.value = v,
              ),
            ],
          ),
        ),
        const SizedBox(height: 8),

        Align(
          alignment: Alignment.centerRight,
          child: FilledButton.tonalIcon(
            style: FilledButton.styleFrom(
              backgroundColor: RaymodFigmaColors.statusNormal,
              foregroundColor: Colors.white,
            ),
            onPressed: controller.resetLostCounter,
            icon: const Icon(Icons.refresh_rounded, size: 18),
            label: const Text('Reiniciar contador de paquetes perdidos'),
          ),
        ),
      ],
    );
  }
}

/// Dibuja la figura lobulada y el arco de progreso con nodo viajero (0, 6, 99, 100)
class _ExpressiveGaugePainter extends CustomPainter {
  final double progress;
  final Color blobColor;

  _ExpressiveGaugePainter({
    required this.progress,
    required this.blobColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final maxR = math.min(size.width, size.height) / 2;
    final ringRadius = maxR - 16;

    final clamped = progress.clamp(0.0, 1.0);
    const startAngle = -math.pi / 2; // 12 en punto
    final sweepAngle = 2 * math.pi * clamped;
    final endAngle = startAngle + sweepAngle;

    // 1. Arco recorrido (si progress == 0 no se dibuja arco, solo el nodo)
    if (clamped > 0.001) {
      final arcPaint = Paint()
        ..color = RaymodFigmaColors.ringTrack
        ..style = PaintingStyle.stroke
        ..strokeCap = clamped >= 0.999 ? StrokeCap.butt : StrokeCap.round
        ..strokeWidth = 14;
      canvas.drawArc(
        Rect.fromCircle(center: center, radius: ringRadius),
        startAngle,
        sweepAngle,
        false,
        arcPaint,
      );
    }

    // 2. Figura lobulada de 8 ondas (Material 3 Expressive)
    final baseBlobRadius = ringRadius * 0.68;
    final waveAmplitude = ringRadius * 0.065;
    const lobes = 8;
    const steps = 240;

    final blobPath = Path();
    for (int i = 0; i <= steps; i++) {
      final theta = (i / steps) * 2 * math.pi;
      final r = baseBlobRadius + waveAmplitude * math.cos(lobes * theta);
      final x = center.dx + r * math.cos(theta);
      final y = center.dy + r * math.sin(theta);
      if (i == 0) {
        blobPath.moveTo(x, y);
      } else {
        blobPath.lineTo(x, y);
      }
    }
    blobPath.close();

    canvas.drawPath(
      blobPath,
      Paint()
        ..color = blobColor
        ..style = PaintingStyle.fill,
    );

    // 3. Nodo circular posicionado exactamente en la punta del arco
    final knobCenter = Offset(
      center.dx + ringRadius * math.cos(endAngle),
      center.dy + ringRadius * math.sin(endAngle),
    );
    canvas.drawCircle(
      knobCenter,
      13.5,
      Paint()..color = RaymodFigmaColors.ringKnobBorder,
    );
    canvas.drawCircle(
      knobCenter,
      10.5,
      Paint()..color = RaymodFigmaColors.ringTrack,
    );
  }

  @override
  bool shouldRepaint(covariant _ExpressiveGaugePainter oldDelegate) =>
      oldDelegate.progress != progress || oldDelegate.blobColor != blobColor;
}

/// Dibuja las 3 expresiones de la nube de Figma: feliz, sincronizando y triste
class _CloudStatePainter extends CustomPainter {
  final _CloudMood mood;
  const _CloudStatePainter({required this.mood});

  @override
  void paint(Canvas canvas, Size size) {
    final cloudPaint = Paint()
      ..color = RaymodFigmaColors.cloudBlue
      ..style = PaintingStyle.fill;

    // Silueta de nube base
    final path = Path()
      ..addRRect(RRect.fromRectAndRadius(
        Rect.fromLTWH(
          size.width * 0.08,
          size.height * 0.42,
          size.width * 0.84,
          size.height * 0.48,
        ),
        const Radius.circular(14),
      ))
      ..addOval(Rect.fromCircle(
        center: Offset(size.width * 0.30, size.height * 0.52),
        radius: size.height * 0.28,
      ))
      ..addOval(Rect.fromCircle(
        center: Offset(size.width * 0.54, size.height * 0.36),
        radius: size.height * 0.34,
      ))
      ..addOval(Rect.fromCircle(
        center: Offset(size.width * 0.74, size.height * 0.54),
        radius: size.height * 0.25,
      ));
    canvas.drawPath(path, cloudPaint);

    final strokePaint = Paint()
      ..color = Colors.white
      ..strokeWidth = 2.4
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;

    if (mood == _CloudMood.syncing) {
      final c = Offset(size.width * 0.52, size.height * 0.58);
      final r = size.height * 0.17;
      canvas.drawArc(
        Rect.fromCircle(center: c, radius: r),
        -0.85 * math.pi,
        0.75 * math.pi,
        false,
        strokePaint,
      );
      canvas.drawArc(
        Rect.fromCircle(center: c, radius: r),
        0.15 * math.pi,
        0.75 * math.pi,
        false,
        strokePaint,
      );
      canvas.drawLine(
        Offset(c.dx + r * 0.92, c.dy - r * 0.35),
        Offset(c.dx + r * 0.55, c.dy - r * 0.35),
        strokePaint,
      );
      canvas.drawLine(
        Offset(c.dx - r * 0.92, c.dy + r * 0.35),
        Offset(c.dx - r * 0.55, c.dy + r * 0.35),
        strokePaint,
      );
      return;
    }

    canvas.drawCircle(
      Offset(size.width * 0.42, size.height * 0.55),
      2.0,
      Paint()..color = Colors.white,
    );
    canvas.drawCircle(
      Offset(size.width * 0.62, size.height * 0.55),
      2.0,
      Paint()..color = Colors.white,
    );

    if (mood == _CloudMood.happy) {
      canvas.drawArc(
        Rect.fromCenter(
          center: Offset(size.width * 0.52, size.height * 0.61),
          width: size.width * 0.18,
          height: size.height * 0.16,
        ),
        0.15 * math.pi,
        0.7 * math.pi,
        false,
        strokePaint,
      );
    } else {
      canvas.drawArc(
        Rect.fromCenter(
          center: Offset(size.width * 0.52, size.height * 0.72),
          width: size.width * 0.18,
          height: size.height * 0.16,
        ),
        1.15 * math.pi,
        0.7 * math.pi,
        false,
        strokePaint,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _CloudStatePainter oldDelegate) =>
      oldDelegate.mood != mood;
}