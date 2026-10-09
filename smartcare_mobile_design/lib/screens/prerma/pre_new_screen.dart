import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';
import '../scanner/scanner_overlay.dart';

class PreNewScreen extends StatefulWidget {
  const PreNewScreen({super.key});
  @override
  State<PreNewScreen> createState() => _PreNewScreenState();
}

class _PreNewScreenState extends State<PreNewScreen> {
  final _product = TextEditingController();
  final _serial = TextEditingController();
  final _fault = TextEditingController();
  final _purchaseDate = TextEditingController();

  Future<void> _scan() async {
    final r = await openScanner(context);
    if (r != null) setState(() => _serial.text = r);
  }

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    return Scaffold(
      appBar: const AppHeader(title: 'New pre-RMA', subtitle: "We'll give you a code for the counter"),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          const InfoBanner(
            icon: PhosphorIconsRegular.qrCode,
            text: "Raise the details now and we'll give you a code. The counter scans it and your RMA is created without re-typing anything.",
          ),
          const SizedBox(height: 18),
          ScField(label: 'Product', controller: _product, hint: 'Hikvision DS-2CD1043G0'),
          const SizedBox(height: 12),
          ScField(label: 'Serial number', controller: _serial, hint: 'Scan the label', monospace: true),
          const SizedBox(height: 12),
          ScField(label: 'What is wrong?', controller: _fault, hint: 'Night vision flickering', maxLines: 3),
          const SizedBox(height: 12),
          ScField(label: 'Purchase date', controller: _purchaseDate, hint: '12 Mar 2025'),
          const SizedBox(height: 14),
          ScButton(label: 'Scan the serial label', icon: PhosphorIconsRegular.scan, kind: ScButtonKind.secondary, expand: true, onTap: _scan),
          const SizedBox(height: 18),
          ScButton(
            label: 'Raise the pre-RMA',
            expand: true,
            onTap: () {
              state.createPreRma(
                product: _product.text.trim().isEmpty ? 'Unspecified product' : _product.text.trim(),
                sn: _serial.text.trim().isEmpty ? 'Not scanned' : _serial.text.trim(),
                prob: _fault.text.trim().isEmpty ? 'Not described' : _fault.text.trim(),
              );
              Navigator.of(context).pop();
            },
          ),
        ],
      ),
    );
  }
}
