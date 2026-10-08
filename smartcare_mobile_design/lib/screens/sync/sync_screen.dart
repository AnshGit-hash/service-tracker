import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

class SyncScreen extends StatelessWidget {
  const SyncScreen({super.key, this.showBack = true});
  final bool showBack;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    return Scaffold(
      appBar: AppHeader(title: 'Offline queue', subtitle: '${state.queue.length} pending · last sync 08:12', showBack: showBack),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          InfoBanner(
            icon: PhosphorIconsRegular.cloudArrowUp,
            text: state.online
                ? 'Connection restored — you can sync now.'
                : 'Still offline. Changes stay on the device and go up automatically when the connection returns.',
          ),
          const SizedBox(height: 16),
          if (state.queue.isEmpty)
            const EmptyState(icon: PhosphorIconsRegular.cloudCheck, text: 'Nothing waiting. Every change is on the server.')
          else
            ...state.queue.map((q) => Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 12),
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                    child: Row(
                      children: [
                        const Icon(PhosphorIconsRegular.clockCountdown, size: 17, color: AppColors.accent400),
                        const SizedBox(width: 11),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(q.label, style: const TextStyle(fontSize: 13)),
                              const SizedBox(height: 3),
                              Text(DateFormat('HH:mm').format(q.at), style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                )),
          const SizedBox(height: 18),
          ScButton(
            label: state.queue.isEmpty ? 'Everything is synced' : 'Sync ${state.queue.length} changes',
            icon: PhosphorIconsRegular.arrowsClockwise,
            expand: true,
            onTap: state.syncNow,
          ),
        ],
      ),
    );
  }
}
