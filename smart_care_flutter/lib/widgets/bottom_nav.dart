import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/offline_queue.dart';
import '../core/session.dart';
import '../dashboard/shared/access_notice.dart';
import '../dashboard/shared/offline_queue_screen.dart';
import 'common.dart';
import 'polling_host.dart';

import '../theme/app_theme.dart';

/// One destination in a role's bottom navigation.
class NavSpec {
  const NavSpec({required this.icon, required this.iconFilled, required this.label, required this.screen, this.badge});
  final IconData icon;
  final IconData iconFilled;
  final String label;
  final Widget screen;

  /// Small count bubble on the icon (e.g. unread alerts). Hidden when null/empty.
  final String? badge;
}

/// The design's tab bar: a bar a shade darker than the ground, a hairline on
/// top, 21px icons that fill in when active and 9.5px labels.
class ScBottomNav extends StatelessWidget {
  const ScBottomNav({super.key, required this.tabs, required this.index, required this.onTap});
  final List<NavSpec> tabs;
  final int index;
  final ValueChanged<int> onTap;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: Color.alphaBlend(Colors.black.withValues(alpha: 0.12), AppColors.bg),
        border: Border(top: BorderSide(color: AppColors.text.withValues(alpha: 0.10))),
      ),
      padding: const EdgeInsets.fromLTRB(6, 7, 6, 4),
      child: Row(
        children: List.generate(tabs.length, (i) {
          final t = tabs[i];
          final active = i == index;
          final color = active ? AppColors.accent : AppColors.textMuted(0.45);
          final hasBadge = t.badge != null && t.badge!.isNotEmpty;
          return Expanded(
            child: InkWell(
              onTap: () => onTap(i),
              borderRadius: BorderRadius.circular(AppRadius.md),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(2, 7, 2, 5),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Stack(
                      clipBehavior: Clip.none,
                      children: [
                        Icon(active ? t.iconFilled : t.icon, size: 21, color: color),
                        if (hasBadge)
                          Positioned(
                            top: -2,
                            right: -8,
                            child: Container(
                              constraints: const BoxConstraints(minWidth: 14, minHeight: 14),
                              padding: const EdgeInsets.symmetric(horizontal: 3),
                              decoration: BoxDecoration(color: AppColors.accent, borderRadius: BorderRadius.circular(8)),
                              alignment: Alignment.center,
                              child: Text(t.badge!, style: const TextStyle(fontSize: 9, fontWeight: FontWeight.w600, color: AppColors.bg, height: 1.1)),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(t.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 9.5, letterSpacing: 0.1, color: color)),
                  ],
                ),
              ),
            ),
          );
        }),
      ),
    );
  }
}

/// A role shell body: the active tab on top of an [IndexedStack] (so each
/// tab keeps its scroll position and loaded data) with [ScBottomNav] below,
/// inside one `SafeArea` so the home indicator inset is applied once.
class NavShell extends StatelessWidget {
  const NavShell({super.key, required this.tabs, required this.index, required this.onTap, this.banner, this.onAlertArrival});
  final List<NavSpec> tabs;
  final int index;
  final ValueChanged<int> onTap;

  /// Shown between the status bar and the tab content (e.g. a load-error
  /// notice). It sits inside the safe area, so it never hides under the notch.
  final Widget? banner;

  /// Called when a new notification for this user arrives, so the role's own
  /// data can reload straight away.
  final VoidCallback? onAlertArrival;

  @override
  Widget build(BuildContext context) {
    final queue = context.watch<OfflineQueue>();
    final showQueue = queue.count > 0;
    final notice = context.watch<AppSession>().accessNotice;
    final showAccess = notice != null && !context.watch<AppSession>().isBlocked;
    final onTop = banner != null || showQueue || showAccess;
    return AlertsSync(
      onArrival: onAlertArrival,
      child: Scaffold(
        body: SafeArea(
          top: false,
          child: Column(
            children: [
              ?banner,
              if (showQueue)
                SafeArea(
                  bottom: false,
                  // With a banner above, that banner already cleared the notch.
                  top: banner == null,
                  child: Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: OfflineBar(
                      count: queue.count,
                      failed: queue.failedCount,
                      syncing: queue.syncing,
                      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OfflineQueueScreen())),
                    ),
                  ),
                ),
              if (showAccess)
                SafeArea(
                  bottom: false,
                  top: banner == null && !showQueue,
                  child: const AccessBanner(),
                ),
              // The banner already consumed the status-bar inset; without this each
              // tab's header would add it a second time.
              //
              // The keyboard is the same: this Scaffold has already made room for it, and each tab
              // is a Scaffold of its own that would take the keyboard's height off again, leaving the
              // tab with no room at all (a "bottom overflowed" stripe and a black page while typing
              // in a search bar). So the tabs are told the keyboard is not their concern.
              Expanded(
                child: MediaQuery.removePadding(
                  context: context,
                  removeTop: onTop,
                  // Inside removePadding, not around it: that one builds its MediaQuery from this
                  // widget's own context, which would put the keyboard back.
                  child: Builder(
                    builder: (context) => MediaQuery.removeViewInsets(
                      context: context,
                      removeBottom: true,
                      child: IndexedStack(index: index, children: tabs.map((t) => t.screen).toList()),
                    ),
                  ),
                ),
              ),
              ScBottomNav(tabs: tabs, index: index, onTap: onTap),
            ],
          ),
        ),
      ),
    );
  }
}
