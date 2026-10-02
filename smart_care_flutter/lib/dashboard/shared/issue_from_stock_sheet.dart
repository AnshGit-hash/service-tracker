import 'package:flutter/material.dart';

import '../../core/onsite_branch.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';

/// The office hands a part to the engineer, taking it off the service center's shelf if the center has it.
/// Resolves to the dispatch body: `expectedAt`, `notes` and (when anything was taken) `issueFromStock`.
Future<Map<String, dynamic>?> showIssueFromStockSheet(BuildContext context, {required StockIssueOptions options}) {
  final query = TextEditingController();
  final expected = TextEditingController();
  final notes = TextEditingController();
  final qty = <String, int>{for (final p in options.onHand) p.id: options.startingQuantity(p)};

  return showScSheet<Map<String, dynamic>>(
    context,
    title: 'Mark as sent',
    subtitle: options.branchName == null ? 'Take the part from stock, or send one that is not in stock.' : 'Take the part from ${options.branchName}\'s stock, or send one that is not in stock.',
    child: StatefulBuilder(builder: (context, setState) {
      final q = query.text.trim().toLowerCase();
      final shown = options.onHand.where((p) => q.isEmpty || '${p.name} ${p.sku ?? ''}'.toLowerCase().contains(q)).toList();
      final taken = qty.entries.where((e) => e.value > 0).toList();
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SectionLabel('From the center\'s stock'),
          if (options.onHand.length > 8) ...[
            ScSearchBar(controller: query, hint: 'Search the stock', onChanged: (_) => setState(() {})),
            const SizedBox(height: 8),
          ],
          if (shown.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text('No stocked part matches.', style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6)))),
          for (final p in shown)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(p.name, style: const TextStyle(fontSize: 14)),
                        Text('${p.goodQty} in stock${options.suggested.containsKey(p.id) ? ' · matches this request' : ''}', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
                      ],
                    ),
                  ),
                  ScIconButton(icon: PhosphorIconsRegular.minus, onTap: (qty[p.id] ?? 0) > 0 ? () => setState(() => qty[p.id] = (qty[p.id] ?? 0) - 1) : null),
                  SizedBox(width: 30, child: Text('${qty[p.id] ?? 0}', textAlign: TextAlign.center, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600))),
                  ScIconButton(icon: PhosphorIconsRegular.plus, onTap: (qty[p.id] ?? 0) < p.goodQty ? () => setState(() => qty[p.id] = (qty[p.id] ?? 0) + 1) : null),
                ],
              ),
            ),
          const SizedBox(height: 10),
          InfoBanner(
            icon: PhosphorIconsRegular.package,
            text: taken.isEmpty ? 'Nothing is taken from stock: the part is being sent from elsewhere.' : 'This takes ${taken.fold<int>(0, (s, e) => s + e.value)} off the center\'s shelf now. If the part is not sent, the stock goes back.',
          ),
          const SizedBox(height: 12),
          ScField(label: 'Expected on (optional)', controller: expected, hint: 'YYYY-MM-DD'),
          const SizedBox(height: 12),
          ScField(label: 'Courier / notes (optional)', controller: notes, maxLines: 2),
          const SizedBox(height: 18),
          ScButton(
            label: 'Mark sent',
            expand: true,
            onTap: () => Navigator.of(context).pop(<String, dynamic>{
              'expectedAt': expected.text.trim(),
              'notes': notes.text.trim(),
              if (taken.isNotEmpty) 'issueFromStock': [for (final e in taken) {'partId': e.key, 'quantity': e.value}],
            }),
          ),
        ],
      );
    }),
  );
}
