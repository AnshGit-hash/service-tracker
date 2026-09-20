import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import 'common.dart';

/// Opens the camera and resolves to the first barcode / QR value read, or to
/// whatever the user types instead. Null if they back out.
Future<String?> scanCode(BuildContext context, {String title = 'Scan serial or RMA', String hint = 'Hold the camera over the barcode on the unit or the RMA slip.'}) {
  return Navigator.of(context).push<String>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => ScanScreen(title: title, hint: hint)));
}

/// Whether [value] looks like an RMA code (`2026-DF8FC0`), as opposed to a
/// serial number. Used to jump straight to an RMA after a scan.
bool looksLikeRmaCode(String value) => RegExp(r'^\d{4}-[A-Za-z0-9]{6}$').hasMatch(value.trim());

class ScanScreen extends StatefulWidget {
  const ScanScreen({super.key, required this.title, required this.hint});
  final String title;
  final String hint;
  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen> with SingleTickerProviderStateMixin {
  final _controller = MobileScannerController(detectionSpeed: DetectionSpeed.noDuplicates);
  late final AnimationController _line = AnimationController(vsync: this, duration: const Duration(milliseconds: 1700))..repeat(reverse: true);
  bool _done = false;
  bool _torch = false;

  @override
  void dispose() {
    _line.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _finish(String value) {
    final v = value.trim();
    if (_done || v.isEmpty) return;
    _done = true;
    HapticFeedback.mediumImpact();
    Navigator.of(context).pop(v);
  }

  Future<void> _typeInstead() async {
    final text = TextEditingController();
    final value = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Type the code', style: TextStyle(fontSize: 16)),
        content: TextField(
          controller: text,
          autofocus: true,
          textCapitalization: TextCapitalization.characters,
          style: const TextStyle(fontFamily: 'Menlo', fontFamilyFallback: ['monospace']),
          decoration: const InputDecoration(hintText: 'Serial number or RMA code'),
          onSubmitted: (v) => Navigator.of(context).pop(v),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(context).pop(text.text), child: const Text('Use this')),
        ],
      ),
    );
    if (value != null) _finish(value);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: Stack(
        fit: StackFit.expand,
        children: [
          MobileScanner(
            controller: _controller,
            onDetect: (capture) {
              for (final b in capture.barcodes) {
                final v = b.rawValue ?? b.displayValue;
                if (v != null && v.trim().isNotEmpty) {
                  _finish(v);
                  return;
                }
              }
            },
            errorBuilder: (context, error) => _Unavailable(denied: error.errorCode == MobileScannerErrorCode.permissionDenied),
          ),
          // The target frame only makes sense while there's a camera to aim.
          ValueListenableBuilder<MobileScannerState>(
            valueListenable: _controller,
            builder: (context, state, _) => state.error != null
                ? const SizedBox.shrink()
                : Stack(fit: StackFit.expand, children: [
                    IgnorePointer(child: Container(color: AppColors.bg.withValues(alpha: 0.35))),
                    Center(child: _Frame(line: _line)),
                  ]),
          ),
          SafeArea(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
                  child: Row(children: [
                    _RoundButton(icon: PhosphorIconsRegular.x, onTap: () => Navigator.of(context).pop()),
                    const SizedBox(width: 12),
                    Expanded(child: Text(widget.title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500))),
                    _RoundButton(
                      icon: _torch ? PhosphorIconsFill.lightning : PhosphorIconsRegular.lightning,
                      onTap: () async {
                        try {
                          await _controller.toggleTorch();
                          setState(() => _torch = !_torch);
                        } catch (_) {}
                      },
                    ),
                  ]),
                ),
                const Spacer(),
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 0, 24, 28),
                  child: Column(
                    children: [
                      Text(widget.hint, textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.textMuted(0.6))),
                      const SizedBox(height: 18),
                      ScButton(label: 'Type it instead', icon: PhosphorIconsRegular.keyboard, kind: ScButtonKind.secondary, expand: true, onTap: _typeInstead),
                    ],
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

class _RoundButton extends StatelessWidget {
  const _RoundButton({required this.icon, required this.onTap});
  final IconData icon;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Material(
        color: AppColors.text.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: InkWell(onTap: onTap, borderRadius: BorderRadius.circular(AppRadius.md), child: SizedBox(width: 36, height: 36, child: Icon(icon, size: 18))),
      );
}

/// 232px square with accent corner brackets and a sweeping scan line.
class _Frame extends StatelessWidget {
  const _Frame({required this.line});
  final Animation<double> line;

  @override
  Widget build(BuildContext context) {
    const size = 232.0;
    Widget corner({bool top = false, bool left = false}) => Positioned(
          top: top ? -1 : null,
          bottom: top ? null : -1,
          left: left ? -1 : null,
          right: left ? null : -1,
          child: Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              border: Border(
                top: top ? const BorderSide(color: AppColors.accent, width: 2) : BorderSide.none,
                bottom: top ? BorderSide.none : const BorderSide(color: AppColors.accent, width: 2),
                left: left ? const BorderSide(color: AppColors.accent, width: 2) : BorderSide.none,
                right: left ? BorderSide.none : const BorderSide(color: AppColors.accent, width: 2),
              ),
              borderRadius: BorderRadius.only(
                topLeft: Radius.circular(top && left ? 18 : 0),
                topRight: Radius.circular(top && !left ? 18 : 0),
                bottomLeft: Radius.circular(!top && left ? 18 : 0),
                bottomRight: Radius.circular(!top && !left ? 18 : 0),
              ),
            ),
          ),
        );
    return IgnorePointer(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          color: AppColors.accent.withValues(alpha: 0.05),
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: AppColors.text.withValues(alpha: 0.14)),
        ),
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            corner(top: true, left: true),
            corner(top: true),
            corner(left: true),
            corner(),
            AnimatedBuilder(
              animation: line,
              builder: (context, _) => Positioned(
                left: 14,
                right: 14,
                top: 14 + (size - 28) * Curves.easeInOut.transform(line.value),
                child: Container(height: 2, decoration: const BoxDecoration(gradient: LinearGradient(colors: [Colors.transparent, AppColors.accent, Colors.transparent]))),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Shown instead of the camera when it can't run (no camera, or no permission).
class _Unavailable extends StatelessWidget {
  const _Unavailable({required this.denied});
  final bool denied;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: AppColors.bg,
      alignment: Alignment.center,
      padding: const EdgeInsets.fromLTRB(40, 0, 40, 160),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(PhosphorIconsRegular.cameraSlash, size: 34, color: AppColors.textMuted(0.4)),
          const SizedBox(height: 14),
          Text(
            denied ? 'Camera access is off. Turn it on for SmartCare in Settings to scan.' : "The camera isn't available on this device.",
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12.5, height: 1.5, color: AppColors.textMuted(0.55)),
          ),
        ],
      ),
    );
  }
}
