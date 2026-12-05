import 'package:material_ui/material_ui.dart';
import 'app_state.dart';
import 'dashboard.dart';
import 'home.dart';
import 'mics_page.dart';
import 'midis_page.dart';
import 'protocol.dart';
import 'theme.dart';
import 'widgets.dart';

void main() => runApp(const RaymodApp());

class RaymodApp extends StatelessWidget {
  final bool startUdp;
  const RaymodApp({super.key, this.startUdp = true});

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'RAY-MOD · detector de anomalías',
        debugShowCheckedModeBanner: false,
        theme: raymodTheme(),
        home: MainShell(startUdp: startUdp),
      );
}

enum _Page { home, charts, midis, mics }

/// Barra superior y la página elegida; la conexión, los motores y la grabación
/// siguen vivos al cambiar de página.
class MainShell extends StatefulWidget {
  final bool startUdp;
  const MainShell({super.key, this.startUdp = true});

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  late final app = AppController(hardware: widget.startUdp);
  _Page page = _Page.home;
  bool about = false;

  @override
  void initState() {
    super.initState();
    if (widget.startUdp) app.start();
  }

  @override
  void dispose() {
    app.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = app.telemetry;
    final body = switch (page) {
      _Page.home => HomePage(controller: t),
      _Page.charts => TelemetryDashboard(controller: t),
      _Page.midis => MidisPage(app: app),
      _Page.mics => MicsPage(app: app),
    };
    return Scaffold(
      body: Stack(children: [
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 36, vertical: 28),
            child: Column(children: [
              Row(children: [
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('RAY-MOD', style: ts(30, w: 800, height: 1.05)),
                  const SizedBox(height: 2),
                  Text('Detector de anomalías', style: ts(12, color: RaymodColors.onSurfaceVariant)),
                ]),
                const Spacer(),
                ValueListenableBuilder<StatusPacket?>(
                  valueListenable: t.latestStatus,
                  builder: (_, st, _) => ValueListenableBuilder<Set<int>>(
                    valueListenable: t.linksUp,
                    builder: (_, up, _) => StatusPill(resolveUiState(st, up.contains(RaymodPorts.status))),
                  ),
                ),
                const Spacer(),
                for (final (p, icon, tip) in [
                  (_Page.home, Icons.home_outlined, 'Vista principal'),
                  (_Page.charts, Icons.show_chart_rounded, 'Gráficas y detector'),
                  (_Page.midis, Icons.piano_rounded, 'Canciones, impresora, fallas y teclado'),
                  (_Page.mics, Icons.mic_none_rounded, 'Micrófonos: escuchar, grabar y FFT'),
                ]) ...[
                  CircleActionButton(
                    icon: icon,
                    tooltip: tip,
                    selected: page == p && !about,
                    onTap: () => setState(() {
                      page = p;
                      about = false;
                    }),
                  ),
                  const SizedBox(width: 10),
                ],
                CircleActionButton(
                  icon: Icons.info_outline,
                  tooltip: 'Acerca de y enlaces',
                  selected: about,
                  onTap: () => setState(() => about = !about),
                ),
              ]),
              const SizedBox(height: 24),
              Expanded(child: body),
            ]),
          ),
        ),
        if (about) ...[
          Positioned.fill(
            child: GestureDetector(
              onTap: () => setState(() => about = false),
              child: Container(color: Colors.black.withValues(alpha: 0.5)),
            ),
          ),
          Center(
            child: Material(
              color: RaymodColors.surfaceHigh,
              borderRadius: BorderRadius.circular(28),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 560, minWidth: 440),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(32, 26, 24, 30),
                  child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Text('Acerca de', style: ts(26, w: 700)),
                      const Spacer(),
                      IconButton(
                        icon: const Icon(Icons.close_rounded, size: 26),
                        tooltip: 'Cerrar',
                        onPressed: () => setState(() => about = false),
                      ),
                    ]),
                    const SizedBox(height: 18),
                    AboutContent(controller: t),
                  ]),
                ),
              ),
            ),
          ),
        ],
      ]),
    );
  }
}
