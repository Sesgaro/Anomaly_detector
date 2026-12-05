import 'dart:math' as math;
import 'package:material_ui/material_ui.dart';
import 'theme.dart';

/// Tarjeta redondeada de todas las páginas
class RCard extends StatelessWidget {
  final Widget child;
  final EdgeInsets padding;
  final Color color;

  const RCard({super.key, required this.child, this.padding = const EdgeInsets.all(20),
      this.color = RaymodColors.surfaceCont});

  @override
  Widget build(BuildContext context) => Material(
        color: color,
        borderRadius: BorderRadius.circular(28),
        child: Padding(padding: padding, child: child),
      );
}

/// Título de tarjeta: ícono, texto y algo a la derecha
class CardTitle extends StatelessWidget {
  final IconData icon;
  final String title;
  final Widget? trailing;

  const CardTitle(this.icon, this.title, {super.key, this.trailing});

  @override
  Widget build(BuildContext context) => Row(children: [
        Icon(icon, color: RaymodColors.primary, size: 20),
        const SizedBox(width: 8),
        Flexible(child: Text(title, style: ts(16, w: 700), overflow: TextOverflow.ellipsis)),
        const Spacer(),
        ?trailing,
      ]);
}

/// Píldora "etiqueta: valor"
class MetricPill extends StatelessWidget {
  final String label, value;
  final Color? color, textColor;

  const MetricPill(this.label, this.value, {super.key, this.color, this.textColor});

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
        decoration: BoxDecoration(
            color: color ?? RaymodColors.surfaceHigh, borderRadius: BorderRadius.circular(18)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Text('$label ', style: ts(12, color: textColor ?? RaymodColors.onSurfaceVariant)),
          Text(value, style: ts(13, w: 700, code: true, color: textColor ?? RaymodColors.onSurface)),
        ]),
      );
}

/// Botón circular de la barra superior (activo: primario; inactivo: contenedor)
class CircleActionButton extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final bool selected;
  final VoidCallback onTap;

  const CircleActionButton(
      {super.key, required this.icon, required this.tooltip, required this.selected, required this.onTap});

  @override
  Widget build(BuildContext context) => Tooltip(
        message: tooltip,
        child: Material(
          color: selected ? RaymodColors.primary : RaymodColors.surfaceHigh,
          shape: const CircleBorder(),
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: onTap,
            child: SizedBox(
              width: 48,
              height: 48,
              child: Icon(icon,
                  color: selected ? RaymodColors.onPrimary : RaymodColors.onSurfaceVariant, size: 22),
            ),
          ),
        ),
      );
}

/// Barra de nivel redondeada
class LevelBar extends StatelessWidget {
  final double value;   // 0..1
  final Color color;

  const LevelBar(this.value, {super.key, this.color = RaymodColors.primary});

  @override
  Widget build(BuildContext context) => ClipRRect(
        borderRadius: BorderRadius.circular(6),
        child: SizedBox(
          height: 11,
          child: Stack(children: [
            Container(color: RaymodColors.surfaceHighest),
            FractionallySizedBox(
              widthFactor: value.clamp(0.0, 1.0),
              child: Container(
                  decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(6))),
            ),
          ]),
        ),
      );
}

/// Varias series sobre una rejilla de 4×4, de 0 a xmax; ejes en texto pequeño.
class PlotPainter extends CustomPainter {
  final List<(List<double>, Color)> series;
  final double ymin, ymax, xmax;
  final String yunit, xunit;

  PlotPainter(this.series, {required this.ymin, required this.ymax, required this.xmax,
      required this.yunit, required this.xunit});

  @override
  void paint(Canvas canvas, Size size) {
    final grid = Paint()
      ..color = RaymodColors.outlineVariant
      ..strokeWidth = 1;
    for (int i = 1; i < 4; i++) {
      canvas.drawLine(Offset(0, size.height * i / 4), Offset(size.width, size.height * i / 4), grid);
      canvas.drawLine(Offset(size.width * i / 4, 0), Offset(size.width * i / 4, size.height), grid);
      _text(canvas, _fmt(xmax * i / 4), Offset(size.width * i / 4 + 3, size.height - 14));
    }
    _text(canvas, '${_fmt(ymax)} $yunit', const Offset(3, 2));
    _text(canvas, _fmt(ymin), Offset(3, size.height - 14));
    _text(canvas, xunit, Offset(size.width - 26, size.height - 14));
    final k = size.height / (ymax - ymin);
    for (final (ys, color) in series) {
      if (ys.length < 2) continue;
      final path = Path();
      for (int i = 0; i < ys.length; i++) {
        final x = size.width * i / (ys.length - 1);
        final y = size.height - (ys[i].clamp(ymin, ymax) - ymin) * k;
        i == 0 ? path.moveTo(x, y) : path.lineTo(x, y);
      }
      canvas.drawPath(
          path,
          Paint()
            ..color = color
            ..strokeWidth = 1.4
            ..style = PaintingStyle.stroke);
    }
  }

  static String _fmt(double v) {
    final a = v.abs();
    if (a >= 100 || a == a.roundToDouble()) return v.toStringAsFixed(0);
    return v.toStringAsPrecision(math.max(1, 3 - (a < 1 ? 0 : 1)));
  }

  void _text(Canvas c, String s, Offset o) {
    final tp = TextPainter(
        text: TextSpan(text: s, style: ts(10, color: RaymodColors.onSurfaceVariant, code: true)),
        textDirection: TextDirection.ltr)
      ..layout();
    tp.paint(c, o);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => true;
}
