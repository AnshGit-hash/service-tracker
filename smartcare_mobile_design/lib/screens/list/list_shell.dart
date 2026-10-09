import 'package:flutter/material.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

/// Shared shell for every "list of cards" screen: header, optional search
/// bar, optional filter chips, scrollable row list (or empty state), and an
/// optional FAB. This is the single reusable list template the design
/// leaned on for 13 different screens — same idea here, minus the toy
/// template engine.
class ListShell extends StatelessWidget {
  const ListShell({
    super.key,
    required this.title,
    required this.subtitle,
    this.showBack = true,
    this.headerActions,
    this.search,
    this.filters,
    required this.rows,
    required this.emptyLabel,
    this.emptyIcon,
    this.fab,
  });

  final String title;
  final String subtitle;
  final bool showBack;
  final List<Widget>? headerActions;
  final Widget? search;
  final Widget? filters;
  final List<Widget> rows;
  final String emptyLabel;
  final IconData? emptyIcon;
  final Widget? fab;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppHeader(title: title, subtitle: subtitle, showBack: showBack, actions: headerActions),
      floatingActionButton: fab,
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (search != null) Padding(padding: const EdgeInsets.only(bottom: 10), child: search),
            if (filters != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: filters),
            Expanded(
              child: rows.isEmpty
                  ? ListView(children: [EmptyState(icon: emptyIcon ?? Icons.inbox_outlined, text: emptyLabel)])
                  : ListView.separated(
                      padding: const EdgeInsets.only(bottom: 90),
                      itemCount: rows.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 9),
                      itemBuilder: (context, i) => rows[i],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class ScFab extends StatelessWidget {
  const ScFab({super.key, required this.icon, this.onTap});
  final IconData icon;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return FloatingActionButton(
      onPressed: onTap,
      backgroundColor: AppColors.accent,
      foregroundColor: Colors.white,
      child: Icon(icon),
    );
  }
}
