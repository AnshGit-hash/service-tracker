import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// SmartCare design tokens — ported 1:1 from the design's OKLCH token sheet
/// (black ground, red accent, grey text). Values below are the sRGB
/// equivalents of the original `oklch(...)` tokens.
class AppColors {
  AppColors._();

  static const bg = Color(0xFF0C0C0C);
  static const surface = Color(0xFF191919);
  static const text = Color(0xFFCFCFCF);
  static const accent = Color(0xFFF52E2F);
  static const accent2 = Color(0xFFED756A);
  static const divider = Color(0x29CFCFCF); // color-text at 16% alpha

  static const neutral100 = Color(0xFFF5F5F5);
  static const neutral200 = Color(0xFFE6E6E6);
  static const neutral300 = Color(0xFFD2D2D2);
  static const neutral400 = Color(0xFFB6B6B6);
  static const neutral500 = Color(0xFF949494);
  static const neutral600 = Color(0xFF747474);
  static const neutral700 = Color(0xFF575757);
  static const neutral800 = Color(0xFF3D3D3D);
  static const neutral900 = Color(0xFF262626);

  static const accent100 = Color(0xFFFFF1EF);
  static const accent200 = Color(0xFFFFDCD7);
  static const accent300 = Color(0xFFFFBFB6);
  static const accent400 = Color(0xFFFF8F83);
  static const accent500 = Color(0xFFFC4B44);
  static const accent600 = Color(0xFFCF2E2C);
  static const accent700 = Color(0xFF9D1F1E);
  static const accent800 = Color(0xFF711514);
  static const accent900 = Color(0xFF490D0B);

  // Alarm/rejected state — deeper and hotter than the accent, so it never
  // reads as an ordinary red accent mark.
  static const dangerFg = Color(0xFFFFECE9);
  static const dangerText = Color(0xFFFF877A);
  static const dangerBg = Color(0xFFAE000D);
  static const dangerGround = Color(0xFF490002);
  static const dangerLine = Color(0xFFD02C2A);

  // Status/role accent chip colors used in the prototype's role picker and
  // status pills — spread around the ring so 6 roles stay distinguishable.
  static const info = Color(0xFF5B9BD5);
  static const success = Color(0xFF4CAF7D);
  static const warning = Color(0xFFE0A63A);

  static Color textMuted(double opacity) => text.withValues(alpha: opacity);
}

class AppRadius {
  AppRadius._();
  static const sm = 4.0;
  static const md = 8.0;
  static const lg = 14.0;
}

class AppSpace {
  AppSpace._();
  static const s1 = 2.8;
  static const s2 = 5.6;
  static const s3 = 8.4;
  static const s4 = 11.2;
  static const s6 = 16.8;
  static const s8 = 22.4;
}

class AppShadows {
  AppShadows._();
  static List<BoxShadow> sm = [
    BoxShadow(color: AppColors.neutral800, blurRadius: 0, spreadRadius: 1),
  ];
  static List<BoxShadow> md = [
    const BoxShadow(color: Colors.black54, blurRadius: 18, offset: Offset(0, 6)),
    BoxShadow(color: AppColors.neutral700, blurRadius: 0, spreadRadius: 1),
  ];
  static List<BoxShadow> lg = [
    const BoxShadow(color: Colors.black87, blurRadius: 40, offset: Offset(0, 16)),
    BoxShadow(color: AppColors.neutral500, blurRadius: 0, spreadRadius: 1),
  ];
}

class AppTheme {
  AppTheme._();

  static TextTheme get _textTheme => GoogleFonts.interTextTheme(
        const TextTheme(),
      ).apply(bodyColor: AppColors.text, displayColor: AppColors.text);

  static ThemeData get dark {
    final base = ThemeData.dark(useMaterial3: true);
    return base.copyWith(
      scaffoldBackgroundColor: AppColors.bg,
      canvasColor: AppColors.bg,
      primaryColor: AppColors.accent,
      colorScheme: base.colorScheme.copyWith(
        surface: AppColors.bg,
        primary: AppColors.accent,
        secondary: AppColors.accent2,
        error: AppColors.dangerBg,
      ),
      textTheme: _textTheme,
      splashFactory: NoSplash.splashFactory,
      highlightColor: Colors.transparent,
      dividerColor: AppColors.divider,
      iconTheme: const IconThemeData(color: AppColors.text),
      appBarTheme: const AppBarTheme(
        backgroundColor: AppColors.bg,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
      ),
      // The mock's FAB is a surface tile with a 1px accent outline and an accent
      // glyph, never a solid red fill.
      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: AppColors.surface,
        foregroundColor: AppColors.accent,
        elevation: 6,
        focusElevation: 6,
        hoverElevation: 6,
        highlightElevation: 3,
        sizeConstraints: const BoxConstraints.tightFor(width: 54, height: 54),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: AppColors.accent)),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: AppColors.surface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg)),
        ),
      ),
      snackBarTheme: const SnackBarThemeData(
        backgroundColor: AppColors.surface,
        contentTextStyle: TextStyle(color: AppColors.text, fontSize: 12.5),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(AppRadius.md))),
      ),
    );
  }
}
