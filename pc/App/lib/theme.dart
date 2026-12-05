import 'package:material_ui/material_ui.dart';

/// Material 3 Expressive oscuro: los mismos roles que la pantalla
/// (display/src/theme.h) y las presentaciones.
class RaymodColors {
  static const surface = Color(0xFF111318);
  static const surfaceLow = Color(0xFF191C20);
  static const surfaceCont = Color(0xFF1D2024);
  static const surfaceHigh = Color(0xFF282A2F);
  static const surfaceHighest = Color(0xFF33353A);
  static const onSurface = Color(0xFFE2E2E9);
  static const onSurfaceVariant = Color(0xFFC4C6D0);
  static const outline = Color(0xFF8E9099);
  static const outlineVariant = Color(0xFF44474E);

  static const primary = Color(0xFFA8C8FF);
  static const onPrimary = Color(0xFF0A305F);
  static const primaryCont = Color(0xFF284777);
  static const onPrimaryCont = Color(0xFFD6E3FF);
  static const secondaryCont = Color(0xFF3E4759);
  static const onSecondaryCont = Color(0xFFDAE2F9);
  static const tertiary = Color(0xFFDCBCE0);
  static const tertiaryCont = Color(0xFF573E5C);

  // Estados del detector: contenedor / texto sobre el contenedor / acento
  static const okCont = Color(0xFF284777), okOn = Color(0xFFD6E3FF);
  static const warnCont = Color(0xFF5B4300), warnOn = Color(0xFFFFDF9E), warn = Color(0xFFF5BF48);
  static const anomCont = Color(0xFF6E3900), anomOn = Color(0xFFFFDCC4), anom = Color(0xFFFFB783);
  static const failCont = Color(0xFF93000A), failOn = Color(0xFFFFDAD6), fail = Color(0xFFFFB4AB);
  static const offCont = Color(0xFF33353A), offOn = Color(0xFFC4C6D0);

  /// Un color por micrófono (1–4)
  static const mics = [primary, warn, Color(0xFF9CD67E), tertiary];
}

const kSans = 'Google Sans';
const kCode = 'Google Sans Code';

/// Estilo de texto. Google Sans es variable: el grosor va también como eje 'wght'.
TextStyle ts(double size,
        {double w = 400, Color color = RaymodColors.onSurface, bool code = false, double? height}) =>
    TextStyle(
      fontFamily: code ? kCode : kSans,
      fontSize: size,
      fontWeight: FontWeight.values[((w / 100).round() - 1).clamp(0, 8)],
      fontVariations: [FontVariation('wght', w)],
      color: color,
      height: height,
    );

ThemeData raymodTheme() {
  const scheme = ColorScheme(
    brightness: Brightness.dark,
    primary: RaymodColors.primary,
    onPrimary: RaymodColors.onPrimary,
    primaryContainer: RaymodColors.primaryCont,
    onPrimaryContainer: RaymodColors.onPrimaryCont,
    secondary: Color(0xFFBEC6DC),
    onSecondary: Color(0xFF283141),
    secondaryContainer: RaymodColors.secondaryCont,
    onSecondaryContainer: RaymodColors.onSecondaryCont,
    tertiary: RaymodColors.tertiary,
    onTertiary: Color(0xFF3F2844),
    tertiaryContainer: RaymodColors.tertiaryCont,
    onTertiaryContainer: Color(0xFFF9D8FD),
    error: RaymodColors.fail,
    onError: Color(0xFF690005),
    errorContainer: RaymodColors.failCont,
    onErrorContainer: RaymodColors.failOn,
    surface: RaymodColors.surface,
    onSurface: RaymodColors.onSurface,
    onSurfaceVariant: RaymodColors.onSurfaceVariant,
    surfaceContainerLowest: Color(0xFF0C0E13),
    surfaceContainerLow: RaymodColors.surfaceLow,
    surfaceContainer: RaymodColors.surfaceCont,
    surfaceContainerHigh: RaymodColors.surfaceHigh,
    surfaceContainerHighest: RaymodColors.surfaceHighest,
    outline: RaymodColors.outline,
    outlineVariant: RaymodColors.outlineVariant,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: RaymodColors.surface,
    fontFamily: kSans,
    tooltipTheme: TooltipThemeData(
      decoration: BoxDecoration(
          color: RaymodColors.surfaceHighest, borderRadius: BorderRadius.circular(8)),
      textStyle: ts(12),
    ),
  );
}
