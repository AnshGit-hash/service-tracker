import 'package:flutter/material.dart';

import '../../core/challan_logistics.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'logistics_panel.dart';

/// Marks a challan sent: says what will happen, and offers the optional courier / hand-carry details
/// (their boxes follow the mode chosen). Resolves to `{'logistics': ...}` when confirmed (the value is null
/// when no details were added), or null when dismissed.
Future<Map<String, dynamic>?> showMarkSentSheet(BuildContext context, {required Map<String, dynamic> challan, required void Function(String message) onError}) {
  return showScSheet<Map<String, dynamic>>(
    context,
    title: 'Mark sent',
    subtitle: '${challan['challanNumber'] ?? ''}',
    child: MarkSentForm(challan: challan, onError: onError),
  );
}

@visibleForTesting
class MarkSentForm extends StatefulWidget {
  const MarkSentForm({super.key, required this.challan, required this.onError});
  final Map<String, dynamic> challan;
  final void Function(String message) onError;

  @override
  State<MarkSentForm> createState() => _MarkSentFormState();
}

class _MarkSentFormState extends State<MarkSentForm> {
  final _logistics = LogisticsController();

  @override
  void dispose() {
    _logistics.dispose();
    super.dispose();
  }

  void _confirm() {
    final input = _logistics.read();
    final error = logisticsError(input, hand: handCarryNeedsName(forReturn: false));
    if (error != null) return widget.onError(error);
    Navigator.of(context).pop({'logistics': logisticsBody(input)});
  }

  @override
  Widget build(BuildContext context) {
    final count = (widget.challan['items'] as List?)?.length ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Mark this challan as sent to ${widget.challan['serviceCenterName'] ?? 'the service centre'} ($count item${count == 1 ? '' : 's'}). Eligible items move to Gone for Service.',
          style: TextStyle(fontSize: 12.5, height: 1.5, color: AppColors.textMuted(0.65)),
        ),
        const SizedBox(height: 16),
        LogisticsPanel(controller: _logistics, units: count),
        const SizedBox(height: 20),
        ScButton(label: 'Confirm mark sent', icon: PhosphorIconsRegular.truck, expand: true, onTap: _confirm),
      ],
    );
  }
}
