import 'package:flutter/material.dart';
import 'dashboard.dart';
import 'figma_home_view.dart';

void main() {
  runApp(const RaymodApp());
}

class RaymodApp extends StatelessWidget {
  const RaymodApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'RAI-MOD — AI Anomalies Detector',
      debugShowCheckedModeBanner: false,
      themeMode: ThemeMode.dark,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF5592BE),
          brightness: Brightness.light,
        ),
      ),
      darkTheme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF5592BE),
          brightness: Brightness.dark,
        ),
      ),
      home: const MainShell(),
    );
  }
}

/// Contenedor principal que comparte la conexión UDP entre la vista Figma y las gráficas
class MainShell extends StatefulWidget {
  const MainShell({super.key});

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  final TelemetryController _controller = TelemetryController();
  bool _showDetailedCharts = false;

  @override
  void initState() {
    super.initState();
    _controller.start();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_showDetailedCharts) {
      return TelemetryDashboard(
        controller: _controller,
        onBackToHome: () => setState(() => _showDetailedCharts = false),
      );
    }

    return RaymodFigmaScreen(
      controller: _controller,
      onOpenDetailedCharts: () => setState(() => _showDetailedCharts = true),
    );
  }
}