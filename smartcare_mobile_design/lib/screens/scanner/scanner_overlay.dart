import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

/// Simulated camera barcode/QR scanner, matching the design's "Simulate a
/// scan" stand-in for a real camera + decode pipeline. Always resolves to
/// the demo serial `C1148829371` (RMA `2026-ZOL4471`), same as the source
/// prototype — swap for a real scanner package (e.g. mobile_scanner) when
/// wiring this up to a backend.
Future<String?> openScanner(BuildContext context) {
  return Navigator.of(context).push<String>(
    PageRouteBuilder(
      opaque: false,
      barrierColor: Colors.black87,
      pageBuilder: (context, _, _) => const _ScannerOverlay(),
      transitionsBuilder: (context, anim, _, child) => FadeTransition(opacity: anim, child: child),
    ),
  );
}

class _ScannerOverlay extends StatefulWidget {
  const _ScannerOverlay();
  @override
  State<_ScannerOverlay> createState() => _ScannerOverlayState();
}

class _ScannerOverlayState extends State<_ScannerOverlay> with SingleTickerProviderStateMixin {
  late final AnimationController _ctl = AnimationController(vsync: this, duration: const Duration(seconds: 2))..repeat(reverse: true);

  @override
  void dispose() {
    _ctl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 10, 10, 0),
              child: Row(
                children: [
                  const Expanded(child: Text('Scan serial or RMA', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w500, color: Colors.white))),
                  IconButton(icon: const Icon(PhosphorIconsRegular.x, color: Colors.white), onPressed: () => Navigator.of(context).pop()),
                ],
              ),
            ),
            Expanded(
              child: Center(
                child: SizedBox(
                  width: 220,
                  height: 220,
                  child: Stack(
                    children: [
                      _corner(Alignment.topLeft),
                      _corner(Alignment.topRight),
                      _corner(Alignment.bottomLeft),
                      _corner(Alignment.bottomRight),
                      AnimatedBuilder(
                        animation: _ctl,
                        builder: (context, _) {
                          return Positioned(
                            top: 8 + _ctl.value * 200,
                            left: 8,
                            right: 8,
                            child: Container(height: 2, color: AppColors.accent),
                          );
                        },
                      ),
                    ],
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 32),
              child: Text(
                'Hold the camera over the barcode on the unit or the RMA slip.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, color: Colors.white.withValues(alpha: 0.6), height: 1.5),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 20, 20, 20),
              child: ScButton(
                label: 'Simulate a scan',
                icon: PhosphorIconsRegular.scan,
                expand: true,
                onTap: () => Navigator.of(context).pop('C1148829371'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _corner(Alignment a) {
    final isTop = a.y < 0;
    final isLeft = a.x < 0;
    return Align(
      alignment: a,
      child: Container(
        width: 28,
        height: 28,
        decoration: BoxDecoration(
          border: Border(
            top: isTop ? const BorderSide(color: AppColors.accent, width: 3) : BorderSide.none,
            bottom: !isTop ? const BorderSide(color: AppColors.accent, width: 3) : BorderSide.none,
            left: isLeft ? const BorderSide(color: AppColors.accent, width: 3) : BorderSide.none,
            right: !isLeft ? const BorderSide(color: AppColors.accent, width: 3) : BorderSide.none,
          ),
        ),
      ),
    );
  }
}
