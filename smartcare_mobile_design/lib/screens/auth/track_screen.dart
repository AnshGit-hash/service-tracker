import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../rma/rma_detail_screen.dart';
import '../scanner/scanner_overlay.dart';

/// Public RMA-status lookup — no account needed.
class TrackScreen extends StatefulWidget {
  const TrackScreen({super.key});
  @override
  State<TrackScreen> createState() => _TrackScreenState();
}

class _TrackScreenState extends State<TrackScreen> {
  final _code = TextEditingController();
  bool _searching = false;
  bool _searched = false;

  Future<void> _run() async {
    final query = _code.text.trim().toUpperCase();
    if (query.isEmpty) return;
    setState(() => _searching = true);
    await Future.delayed(const Duration(milliseconds: 700));
    if (!mounted) return;
    setState(() {
      _searching = false;
      _searched = true;
    });
    final state = context.read<AppState>();
    final match = state.rmas.where((r) => r.rma.toUpperCase() == query);
    final rma = match.isNotEmpty ? match.first : null;
    if (rma == null) {
      setState(() {});
      return;
    }
    if (!mounted) return;
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: rma.id, anonymous: true)));
  }

  Future<void> _scan() async {
    final result = await openScanner(context);
    if (result == null || !mounted) return;
    setState(() => _code.text = '2026-ZOL4471');
    context.read<AppState>().showToast('Serial $result matched RMA 2026-ZOL4471');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: const AppHeader(title: 'Track a repair', subtitle: 'Public status lookup'),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Container(
                    height: 46,
                    padding: const EdgeInsets.symmetric(horizontal: 13),
                    decoration: BoxDecoration(color: AppColors.surface, border: Border.all(color: AppColors.divider), borderRadius: BorderRadius.circular(AppRadius.md)),
                    alignment: Alignment.centerLeft,
                    child: TextField(
                      controller: _code,
                      textCapitalization: TextCapitalization.characters,
                      style: const TextStyle(fontSize: 15, fontFamily: 'monospace', letterSpacing: 0.4, color: AppColors.text),
                      decoration: InputDecoration(isDense: true, border: InputBorder.none, hintText: '2026-ZOL4471', hintStyle: TextStyle(color: AppColors.textMuted(0.4))),
                    ),
                  ),
                ),
                const SizedBox(width: 9),
                ScIconButton(icon: PhosphorIconsRegular.scan, onTap: _scan),
              ],
            ),
            const SizedBox(height: 10),
            ScButton(label: _searching ? 'Searching…' : 'Track repair', expand: true, onTap: _searching ? null : _run),
            if (_searched && !_searching)
              Padding(
                padding: const EdgeInsets.only(top: 52),
                child: EmptyState(icon: PhosphorIconsRegular.magnifyingGlass, text: 'No repair found with that code.\nCheck it and try again.'),
              )
            else if (!_searched)
              const EmptyState(
                icon: PhosphorIconsRegular.magnifyingGlass,
                text: 'Enter the RMA code from your service slip.\nNo account needed.',
                padding: EdgeInsets.only(top: 52),
              ),
          ],
        ),
      ),
    );
  }
}
