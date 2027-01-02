import 'package:flutter/material.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import '../core/helpers.dart';
import '../core/status_rules.dart';
import '../theme/app_theme.dart';
import 'scan_screen.dart';

/// The backend has several independent status vocabularies (RMA-level,
/// on-site, service-center item-level, transport-challan) — see
/// API_REFERENCE.md and CURRENT_ARCHITECTURE.md §6. Rather than a fixed
/// enum per domain, tag color is derived generically from the status
/// string's shape: a small set of "this is bad/terminal-negative" and
/// "this is a not-yet-started" keyword groups, everything else reads as
/// the brand-accent "in progress / positive" pill.
/// The design's RMA status vocabulary: a friendly label and a tonal pill per
/// status. Hue can't separate states (everything is red), so lightness does —
/// waiting states stay grey, active work takes the mid reds, and only the
/// rejected state is the hot alarm red.
const Map<String, String> kRmaStatusLabels = {
  'in_for_service': 'In for service',
  'gone_for_service': 'At service centre',
  'in_house_repair': 'Under repair',
  'back_from_service': 'Ready for pickup',
  'same_day_replacement': 'Replaced',
  'rejected_for_service': 'Rejected',
  'doa': 'DOA',
};

const Map<String, ({Color bg, Color fg})> _kRmaStatusPalette = {
  'in_for_service': (bg: AppColors.neutral900, fg: AppColors.neutral300),
  'gone_for_service': (bg: AppColors.neutral800, fg: AppColors.neutral100),
  'in_house_repair': (bg: AppColors.accent900, fg: AppColors.accent200),
  'back_from_service': (bg: AppColors.accent800, fg: AppColors.accent100),
  'same_day_replacement': (bg: Color(0xFF3B1E1B), fg: Color(0xFFF3D3CE)),
  'rejected_for_service': (bg: AppColors.dangerBg, fg: AppColors.dangerFg),
  'doa': (bg: AppColors.dangerGround, fg: AppColors.dangerText),
};

/// `closed` is also an on-site and challan status, so "Delivered" (a repair
/// handed back to its owner) only applies where the caller says it's an RMA.
const _kRmaClosedPalette = (bg: Colors.transparent, fg: AppColors.neutral500);

/// Friendly label for an RMA status key; falls back to a title-cased key for
/// the other backend vocabularies (on-site, service-centre, challan).
String statusLabel(String raw, {bool rma = false}) => (rma && raw == 'closed') ? 'Delivered' : (kRmaStatusLabels[raw] ?? labelize(raw));

({Color bg, Color fg}) statusPalette(String status, {bool rma = false}) {
  if (rma && status == 'closed') return _kRmaClosedPalette;
  final exact = _kRmaStatusPalette[status];
  if (exact != null) return exact;
  final s = status.toLowerCase();
  const negative = ['reject', 'cancel', 'inactive', 'unrepairable', 'fail', 'overdue', 'escalat', 'grace', 'expired'];
  const waiting = ['open', 'unassigned', 'draft', 'available', 'contacted'];
  // Finished / settled states go quiet (neutral), like the design's Paid,
  // Converted and Active chips; only work that needs attention stays red.
  const done = ['resolved', 'closed', 'paid', 'complete', 'deliver', 'converted', 'approved', 'received', 'active'];
  if (negative.any(s.contains)) return (bg: AppColors.dangerGround, fg: AppColors.dangerText);
  // Came back from a service center still broken — needs another repair
  // attempt, and must read as distinct from 'available' good stock.
  if (s == 'unrepaired') return (bg: AppColors.warning.withValues(alpha: 0.18), fg: AppColors.warning);
  // "Partially received" is still open work, not a settled state.
  if (s.contains('partial')) return (bg: AppColors.accent800, fg: AppColors.accent100);
  if (done.any(s.contains)) return (bg: AppColors.neutral800, fg: AppColors.neutral100);
  if (waiting.any(s.contains)) return (bg: AppColors.neutral900, fg: AppColors.textMuted(0.55));
  return (bg: AppColors.accent800, fg: AppColors.accent100);
}

/// The SmartCare "SC" mark. The image has a pure-black ground; blending it with
/// [BlendMode.lighten] against the app's ground makes that black fall away, the
/// design system's `.lighten` treatment for imagery.
class BrandMark extends StatelessWidget {
  const BrandMark({super.key, this.size = 56, this.radius = 12});
  final double size;
  final double radius;

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: Image.asset('assets/images/sc_mark.png', width: size, height: size, color: AppColors.bg, colorBlendMode: BlendMode.lighten),
    );
  }
}

/// A small uppercase, tracked-out section label — e.g. "Units on this challan".
class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key, this.padding});
  final String text;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: padding ?? const EdgeInsets.only(bottom: 10),
      child: Text(
        text.toUpperCase(),
        style: TextStyle(fontSize: 10, letterSpacing: 1.2, color: AppColors.textMuted(0.45)),
      ),
    );
  }
}

/// A colored pill used for statuses/tags across the app.
class ScTag extends StatelessWidget {
  const ScTag(this.label, {super.key, this.bg = AppColors.accent800, this.fg = AppColors.accent100, this.small = false});
  final String label;
  final Color bg;
  final Color fg;
  final bool small;

  /// Builds a pill from a raw backend status string (e.g. `in_house_repair`,
  /// `engineer_en_route`) — labelizes it for display and derives color via
  /// [statusPalette].
  ///
  /// Pass [rma] for repair statuses so `closed` reads "Delivered"; on-site jobs
  /// and challans that are `closed` just say "Closed".
  factory ScTag.status(String rawStatus, {bool small = false, bool rma = false}) {
    final palette = statusPalette(rawStatus, rma: rma);
    return ScTag(statusLabel(rawStatus, rma: rma), bg: palette.bg, fg: palette.fg, small: small);
  }

  @override
  Widget build(BuildContext context) {
    // Several backend status vocabularies (RMA, on-site, service-center,
    // challan) include long multi-word values — e.g. "Rejected For
    // Service", "Same Day Replacement", "Engineer En Route". Since this
    // pill is usually placed as a fixed-size sibling next to an `Expanded`
    // title in a `Row`, an unconstrained label here just shrinks that
    // title into unreadable narrowness instead of truncating itself.
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 132),
      child: Container(
        padding: EdgeInsets.symmetric(horizontal: small ? 8 : 9, vertical: small ? 2 : 3),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(6)),
        child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: small ? 10 : 10.5, color: fg, letterSpacing: 0.2, height: 1.3)),
      ),
    );
  }
}

enum ScButtonKind { primary, secondary, ghost, danger }

class ScButton extends StatelessWidget {
  const ScButton({
    super.key,
    required this.label,
    this.onTap,
    this.icon,
    this.kind = ScButtonKind.primary,
    this.expand = false,
    this.dense = false,
  });

  final String label;
  final VoidCallback? onTap;
  final IconData? icon;
  final ScButtonKind kind;
  final bool expand;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final disabled = onTap == null;
    Color fg;
    Color border;
    Color bg = Colors.transparent;
    switch (kind) {
      case ScButtonKind.primary:
        fg = AppColors.accent;
        border = AppColors.accent;
      case ScButtonKind.secondary:
        fg = AppColors.text;
        border = AppColors.divider;
      case ScButtonKind.ghost:
        fg = AppColors.accent;
        border = Colors.transparent;
      case ScButtonKind.danger:
        fg = AppColors.dangerText;
        border = AppColors.dangerLine;
    }
    // A disabled outline should read as inactive, not as a dimmer live button.
    if (disabled) border = border.withValues(alpha: 0.35);
    final child = Row(
      mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (icon != null) ...[Icon(icon, size: 18, color: disabled ? fg.withValues(alpha: 0.45) : fg), const SizedBox(width: 8)],
        Flexible(
          child: Text(
            label,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500, color: disabled ? fg.withValues(alpha: 0.45) : fg),
          ),
        ),
      ],
    );
    return Opacity(
      opacity: disabled ? 0.7 : 1,
      child: Material(
        color: bg,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Container(
            width: expand ? double.infinity : null,
            constraints: BoxConstraints(minHeight: dense ? 40 : 46),
            padding: const EdgeInsets.symmetric(horizontal: 14),
            decoration: BoxDecoration(
              border: Border.all(color: border),
              borderRadius: BorderRadius.circular(AppRadius.md),
            ),
            // `alignment:` on the Container would make it fill any bounded width
            // (e.g. inside a Wrap), so centre with a Center that only shrinks
            // horizontally when the button isn't `expand`.
            child: Center(widthFactor: expand ? null : 1, child: child),
          ),
        ),
      ),
    );
  }
}

class ScIconButton extends StatelessWidget {
  const ScIconButton({super.key, required this.icon, this.onTap, this.badge});
  final IconData icon;
  final VoidCallback? onTap;
  final String? badge;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          width: 34,
          height: 34,
          alignment: Alignment.center,
          decoration: BoxDecoration(border: Border.all(color: AppColors.divider), borderRadius: BorderRadius.circular(AppRadius.md)),
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Icon(icon, size: 17, color: AppColors.text),
              if (badge != null)
                Positioned(
                  top: -6,
                  right: -6,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                    constraints: const BoxConstraints(minWidth: 15, minHeight: 15),
                    decoration: BoxDecoration(color: AppColors.accent, borderRadius: BorderRadius.circular(9)),
                    alignment: Alignment.center,
                    child: Text(badge!, style: const TextStyle(fontSize: 9, fontWeight: FontWeight.w600, color: AppColors.bg)),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Header bar used on every screen but Login: optional back button, title +
/// subtitle, and up to a couple of trailing icon actions.
class AppHeader extends StatelessWidget implements PreferredSizeWidget {
  const AppHeader({super.key, required this.title, this.subtitle, this.actions, this.showBack = true});
  final String title;
  final String? subtitle;
  final List<Widget>? actions;
  final bool showBack;

  @override
  Size get preferredSize => const Size.fromHeight(66);

  @override
  Widget build(BuildContext context) {
    final canPop = showBack && Navigator.of(context).canPop();
    return SafeArea(
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(18, 6, 18, 12),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            if (canPop) ...[
              ScIconButton(icon: PhosphorIconsRegular.arrowLeft, onTap: () => Navigator.of(context).maybePop()),
              const SizedBox(width: 12),
            ],
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w500, letterSpacing: -0.2, height: 1.15)),
                  if (subtitle != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Text(subtitle!, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
                    ),
                ],
              ),
            ),
            if (actions != null) ...[
              const SizedBox(width: 8),
              ...actions!.map((a) => Padding(padding: const EdgeInsets.only(left: 8), child: a)),
            ],
          ],
        ),
      ),
    );
  }
}

class FactRow extends StatelessWidget {
  const FactRow({super.key, required this.k, required this.v, this.width = 104});
  final String k;
  final String v;
  final double width;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 9),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(width: width, child: Text(k, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45)))),
              const SizedBox(width: 12),
              Expanded(child: Text(v, textAlign: TextAlign.right, style: const TextStyle(fontSize: 12.5))),
            ],
          ),
        ),
        const FadeRule(),
      ],
    );
  }
}

/// The design's hairline: fades to transparent over ~24px at each end rather
/// than stopping cleanly.
class FadeRule extends StatelessWidget {
  const FadeRule({super.key, this.alpha = 0.09});
  final double alpha;

  @override
  Widget build(BuildContext context) {
    final rule = AppColors.text.withValues(alpha: alpha);
    return Container(
      height: 1,
      decoration: BoxDecoration(gradient: LinearGradient(colors: [Colors.transparent, rule, rule, Colors.transparent], stops: const [0, 0.07, 0.93, 1])),
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.text, this.padding});
  final IconData icon;
  final String text;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: double.infinity,
      child: Padding(
      padding: padding ?? const EdgeInsets.symmetric(vertical: 56),
      child: Column(
        children: [
          Icon(icon, size: 30, color: AppColors.textMuted(0.4)),
          const SizedBox(height: 12),
          Text(text, textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.4))),
        ],
      ),
      ),
    );
  }
}

/// Generic card used across every list screen.
class ScListRow extends StatelessWidget {
  const ScListRow({
    super.key,
    required this.title,
    required this.sub,
    required this.tag,
    required this.icon,
    required this.meta,
    this.flag,
    this.onTap,
    this.leading,
    this.monoTitle = false,
  });

  final String title;
  final String sub;
  final Widget tag;
  final IconData icon;
  final String meta;
  final String? flag;
  final VoidCallback? onTap;
  final Widget? leading;

  /// Set the title in monospace (RMA codes, serial numbers, ticket ids).
  final bool monoTitle;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppRadius.md),
            border: Border.all(color: AppColors.neutral800),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (leading != null) ...[leading!, const SizedBox(width: 10)],
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: monoTitle ? 14.5 : 15, fontWeight: FontWeight.w500, letterSpacing: monoTitle ? 0.2 : -0.1, fontFamily: monoTitle ? 'Menlo' : null, fontFamilyFallback: monoTitle ? ['monospace'] : null)),
                        const SizedBox(height: 4),
                        Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  tag,
                ],
              ),
              const SizedBox(height: 9),
              Row(
                children: [
                  Icon(icon, size: 13, color: AppColors.textMuted(0.45)),
                  const SizedBox(width: 6),
                  Expanded(child: Text(meta, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45)))),
                  if (flag != null) Text(flag!, style: const TextStyle(fontSize: 11, color: AppColors.accent, fontWeight: FontWeight.w500)),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Row-strip fact card used for RMA "Request details" style blocks, wrapped
/// in a surface container.
class FactCard extends StatelessWidget {
  const FactCard({super.key, required this.rows});
  final List<FactRow> rows;

  @override
  Widget build(BuildContext context) {
    return Column(children: rows);
  }
}

/// A vertical status-update history — newest first, each entry showing its label,
/// timestamp, an optional note and who made it. Shared by the request-detail screen
/// (editable, via [onTapEntry]) and the read-only deleted-request view.
/// One row of an RMA's history. [details] are its label and text pairs, shown when the row is opened.
class RmaTimelineEntry {
  const RmaTimelineEntry({required this.label, required this.at, this.note = '', this.by = '', this.item = '', this.details = const [], this.onEdit});
  final String label;
  final String at;
  final String note;
  final String by;
  final String item;
  final List<({String label, String text, String? href})> details;
  final VoidCallback? onEdit;
}

/// An RMA's history, newest first. A tap opens a row's details; the pencil corrects it, where that is allowed.
class RmaTimeline extends StatefulWidget {
  const RmaTimeline({super.key, required this.entries, this.onOpenLink});
  final List<RmaTimelineEntry> entries;
  final ValueChanged<String>? onOpenLink;

  @override
  State<RmaTimeline> createState() => _RmaTimelineState();
}

class _RmaTimelineState extends State<RmaTimeline> {
  /// Indexes into [RmaTimeline.entries]: rows are only ever added at the end.
  final _open = <int>{};

  @override
  Widget build(BuildContext context) {
    final entries = widget.entries;
    if (entries.isEmpty) return Text('No entries yet.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)));
    return Column(
      children: List.generate(entries.length, (i) {
        final index = entries.length - 1 - i;
        final e = entries[index];
        final isLast = i == entries.length - 1;
        final open = _open.contains(index);
        final row = IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Column(children: [
                Container(width: 22, height: 22, decoration: BoxDecoration(shape: BoxShape.circle, color: AppColors.surface, border: Border.all(color: AppColors.neutral800)), alignment: Alignment.center, child: const Icon(PhosphorIconsRegular.arrowsClockwise, size: 11, color: AppColors.accent)),
                if (!isLast) Expanded(child: Container(width: 1.5, color: AppColors.neutral800)),
              ]),
              const SizedBox(width: 11),
              Expanded(
                child: Padding(
                  padding: EdgeInsets.only(bottom: isLast ? 0 : 16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(children: [
                        Expanded(child: Text(e.label, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500))),
                        Text(e.at, style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
                        if (e.details.isNotEmpty) ...[
                          const SizedBox(width: 6),
                          Icon(open ? PhosphorIconsRegular.caretUp : PhosphorIconsRegular.caretDown, size: 13, color: AppColors.textMuted(0.4)),
                        ],
                      ]),
                      if (e.item.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 3), child: Text(e.item, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.6)))),
                      if (e.note.isNotEmpty && !open) Padding(padding: const EdgeInsets.only(top: 3), child: Text(e.note, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6)))),
                      if (e.by.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 3), child: Text('by ${e.by}', style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4)))),
                      if (open)
                        for (final d in e.details)
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: d.href == null
                                ? Text.rich(
                                    TextSpan(children: [
                                      TextSpan(text: '${d.label}: ', style: TextStyle(color: AppColors.textMuted(0.5))),
                                      TextSpan(text: d.text),
                                    ]),
                                    style: const TextStyle(fontSize: 11.5, height: 1.4),
                                  )
                                : InkWell(onTap: () => widget.onOpenLink?.call(d.href!), child: Text('${d.label}: ${d.text}', style: const TextStyle(fontSize: 11.5, color: AppColors.accent))),
                          ),
                    ],
                  ),
                ),
              ),
              if (e.onEdit != null)
                IconButton(
                  tooltip: 'Edit entry',
                  visualDensity: VisualDensity.compact,
                  icon: Icon(PhosphorIconsRegular.notePencil, size: 16, color: AppColors.textMuted(0.6)),
                  onPressed: e.onEdit,
                ),
            ],
          ),
        );
        if (e.details.isEmpty) return row;
        return InkWell(onTap: () => setState(() => open ? _open.remove(index) : _open.add(index)), child: row);
      }),
    );
  }
}

/// The history rows of an RMA as [RmaTimeline] shows them. [onEdit] gives a row's pencil, or null for none.
List<RmaTimelineEntry> rmaTimelineEntries(List<Map> updates, {VoidCallback? Function(Map update)? onEdit}) => [
      for (final u in updates)
        () {
          final details = u['details'];
          final note = '${(details is Map ? details['notes'] : null) ?? ''}';
          final status = '${u['status'] ?? ''}';
          final name = rmaStatusName(status);
          final serial = serialOf(details is Map ? details['item'] : null);
          return RmaTimelineEntry(
            // A service center's own statuses have no name in that list.
            label: name == status ? labelize(status) : name,
            at: formatDate(u['updatedAt']),
            note: note == 'null' ? '' : note,
            by: '${u['updatedBy'] ?? ''}',
            item: [if (serial.isNotEmpty) serial, if (!isLiveUpdate(u)) 'undone'].join(' · '),
            details: [...historyDetailRows(details), ...historyChangeRows(details)],
            onEdit: onEdit?.call(u),
          );
        }(),
    ];

class ScSearchBar extends StatelessWidget {
  const ScSearchBar({super.key, required this.controller, required this.hint, this.onScan, this.onChanged});
  final TextEditingController controller;
  final String hint;
  final VoidCallback? onScan;
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: Container(
            height: 40,
            padding: const EdgeInsets.symmetric(horizontal: 11),
            decoration: BoxDecoration(color: AppColors.surface, border: Border.all(color: AppColors.divider), borderRadius: BorderRadius.circular(AppRadius.md)),
            child: Row(
              children: [
                Icon(PhosphorIconsRegular.magnifyingGlass, size: 15, color: AppColors.textMuted(0.45)),
                const SizedBox(width: 8),
                Expanded(
                  child: TextField(
                    controller: controller,
                    onChanged: onChanged,
                    style: const TextStyle(fontSize: 13.5, color: AppColors.text),
                    decoration: InputDecoration(
                      isDense: true,
                      border: InputBorder.none,
                      hintText: hint,
                      hintStyle: TextStyle(color: AppColors.textMuted(0.4)),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        if (onScan != null) ...[
          const SizedBox(width: 8),
          ScIconButton(icon: PhosphorIconsRegular.scan, onTap: onScan),
        ],
      ],
    );
  }
}

class FilterChips extends StatelessWidget {
  const FilterChips({super.key, required this.options, required this.value, required this.onChanged, this.labelBuilder});
  final List<String> options;
  final String value;
  final ValueChanged<String> onChanged;

  /// Override how an option is shown (e.g. RMA filters that say "Delivered").
  final String Function(String option)? labelBuilder;

  /// Options are often raw backend keys (`in_for_service`, `all`); show those as
  /// readable labels while leaving already-formatted ones ("Firm admins") alone.
  static String _display(String o) => kRmaStatusLabels[o] ?? ((o.contains('_') || (o == o.toLowerCase() && !o.contains(' '))) ? labelize(o) : o);

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 34,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: options.length,
        separatorBuilder: (_, _) => const SizedBox(width: 7),
        itemBuilder: (context, i) {
          final o = options[i];
          final selected = o == value;
          return Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: () => onChanged(o),
              borderRadius: BorderRadius.circular(20),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                decoration: BoxDecoration(
                  border: Border.all(color: selected ? AppColors.accent : AppColors.divider),
                  borderRadius: BorderRadius.circular(20),
                ),
                alignment: Alignment.center,
                child: Text(labelBuilder?.call(o) ?? _display(o), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: selected ? AppColors.accent : AppColors.text)),
              ),
            ),
          );
        },
      ),
    );
  }
}

/// Text-input field styled like the design's `.input`.
class ScField extends StatelessWidget {
  const ScField({super.key, required this.label, this.controller, this.hint, this.obscure = false, this.monospace = false, this.maxLines = 1, this.textCapitalization = TextCapitalization.none, this.onChanged, this.scan = false, this.keyboardType, this.autofocus = false, this.readOnly = false});
  final String label;
  final bool autofocus;

  /// Shown like a field but can't be edited (the value is fixed elsewhere).
  final bool readOnly;
  final TextEditingController? controller;
  final TextInputType? keyboardType;

  /// Adds a camera button that fills the field from a scanned barcode / QR code.
  final bool scan;
  final String? hint;
  final bool obscure;
  final bool monospace;
  final int maxLines;
  final TextCapitalization textCapitalization;
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.65))),
        const SizedBox(height: 6),
        TextField(
          controller: controller,
          autofocus: autofocus,
          readOnly: readOnly,
          obscureText: obscure,
          maxLines: maxLines,
          keyboardType: keyboardType,
          textCapitalization: textCapitalization,
          onChanged: onChanged,
          style: TextStyle(fontSize: 14.5, color: AppColors.text, fontFamily: monospace ? 'Menlo' : null, fontFamilyFallback: monospace ? ['monospace'] : null),
          decoration: InputDecoration(
            isDense: true,
            suffixIcon: scan && controller != null
                ? IconButton(
                    tooltip: 'Scan',
                    icon: Icon(PhosphorIconsRegular.scan, size: 19, color: AppColors.textMuted(0.65)),
                    onPressed: () async {
                      final v = await scanCode(context, title: 'Scan $label');
                      if (v == null) return;
                      controller!.text = v;
                      onChanged?.call(v);
                    },
                  )
                : null,
            filled: true,
            fillColor: AppColors.surface,
            hintText: hint,
            hintStyle: TextStyle(color: AppColors.textMuted(0.4)),
            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(AppRadius.md), borderSide: const BorderSide(color: AppColors.divider)),
            enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppRadius.md), borderSide: const BorderSide(color: AppColors.divider)),
            focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppRadius.md), borderSide: const BorderSide(color: AppColors.accent)),
          ),
        ),
      ],
    );
  }
}

/// Offline queue banner shown just under the header on tab roots.
class OfflineBar extends StatelessWidget {
  const OfflineBar({super.key, required this.count, required this.onTap, this.failed = 0, this.syncing = false});
  final int count;
  final VoidCallback onTap;

  /// Actions the server rejected on replay (need the user's attention).
  final int failed;
  final bool syncing;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
      child: Material(
        color: AppColors.neutral900,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
            child: Row(
              children: [
                Icon(syncing ? PhosphorIconsRegular.cloudArrowUp : PhosphorIconsRegular.cloudSlash, size: 16, color: AppColors.accent400),
                const SizedBox(width: 9),
                Expanded(
                  child: RichText(
                    overflow: TextOverflow.ellipsis,
                    text: TextSpan(
                      style: const TextStyle(fontSize: 11.5, height: 1.35, color: AppColors.text),
                      children: [
                        TextSpan(text: syncing ? 'Syncing — ' : (failed > 0 && failed == count ? 'Needs attention — ' : 'Waiting for signal — ')),
                        TextSpan(
                          text: failed > 0 ? '$failed failed${count > failed ? ', ${count - failed} waiting' : ''}' : '$count ${count == 1 ? 'update' : 'updates'} waiting to sync',
                          style: TextStyle(color: AppColors.textMuted(0.55)),
                        ),
                      ],
                    ),
                  ),
                ),
                Icon(PhosphorIconsRegular.caretRight, size: 14, color: AppColors.textMuted(0.45)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The 5-step RMA / 4-step job progress stepper. Reached steps are an accent
/// ring + glyph; only the current step carries a tinted fill.
class FlowStepper extends StatelessWidget {
  const FlowStepper({super.key, required this.labels, required this.icons, required this.currentIndex});
  final List<String> labels;
  final List<IconData> icons;
  final int currentIndex;

  @override
  Widget build(BuildContext context) {
    final idle = AppColors.textMuted(0.3);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: List.generate(labels.length, (i) {
        final done = i <= currentIndex;
        final current = i == currentIndex;
        final fg = done ? AppColors.accent : idle;
        return Expanded(
          child: Stack(
            alignment: Alignment.topCenter,
            children: [
              if (i < labels.length - 1)
                Positioned(
                  top: 14.5,
                  left: 0,
                  right: 0,
                  child: FractionallySizedBox(
                    alignment: Alignment.centerRight,
                    widthFactor: 0.5,
                    child: Container(height: 2, color: i < currentIndex ? AppColors.accent : AppColors.neutral800),
                  ),
                ),
              if (i > 0)
                Positioned(
                  top: 14.5,
                  left: 0,
                  right: 0,
                  child: FractionallySizedBox(
                    alignment: Alignment.centerLeft,
                    widthFactor: 0.5,
                    child: Container(height: 2, color: i - 1 < currentIndex ? AppColors.accent : AppColors.neutral800),
                  ),
                ),
              Column(
                children: [
                  Container(
                    width: 31,
                    height: 31,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: current ? AppColors.accent.withValues(alpha: 0.18) : AppColors.bg,
                      border: Border.all(color: done ? AppColors.accent : AppColors.neutral800, width: 1.5),
                    ),
                    alignment: Alignment.center,
                    child: Icon(icons[i], size: 15, color: fg),
                  ),
                  const SizedBox(height: 7),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 1),
                    child: Text(labels[i], textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 8.5, height: 1.25, color: fg)),
                  ),
                ],
              ),
            ],
          ),
        );
      }),
    );
  }
}

class SelectableUnitRow extends StatelessWidget {
  const SelectableUnitRow({super.key, required this.sn, required this.name, required this.selected, this.onTap, this.ring});
  final String sn;
  final String name;
  final bool selected;
  final VoidCallback? onTap;
  final Color? ring;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppRadius.md),
            border: Border.all(color: ring ?? (selected ? AppColors.accent : AppColors.neutral800)),
          ),
          child: Row(
            children: [
              Icon(
                selected ? PhosphorIconsFill.checkSquare : PhosphorIconsRegular.square,
                size: 18,
                color: selected ? AppColors.accent : AppColors.textMuted(0.4),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(sn, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.3, fontWeight: FontWeight.w500)),
                    const SizedBox(height: 3),
                    Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45))),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class RadioRow extends StatelessWidget {
  const RadioRow({super.key, required this.label, required this.selected, this.onTap, this.icon});
  final String label;
  final bool selected;
  final VoidCallback? onTap;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppRadius.md),
            border: Border.all(color: selected ? AppColors.accent : AppColors.neutral800),
          ),
          child: Row(
            children: [
              if (icon != null) ...[Icon(icon, size: 18, color: AppColors.accent), const SizedBox(width: 10)],
              Expanded(child: Text(label, style: const TextStyle(fontSize: 13.5))),
              Icon(
                selected ? PhosphorIconsFill.radioButton : PhosphorIconsRegular.circle,
                size: 18,
                color: selected ? AppColors.accent : AppColors.textMuted(0.35),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class InfoBanner extends StatelessWidget {
  const InfoBanner({super.key, required this.icon, required this.text, this.color = AppColors.accent});
  final IconData icon;
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800), color: AppColors.surface),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 19, color: color),
          const SizedBox(width: 11),
          Expanded(child: Text(text, style: TextStyle(fontSize: 12, height: 1.5, color: AppColors.textMuted(0.75)))),
        ],
      ),
    );
  }
}

class MenuRow extends StatelessWidget {
  const MenuRow({super.key, required this.icon, required this.label, required this.sub, this.onTap, this.filled = true});
  final IconData icon;
  final String label;
  final String sub;
  final VoidCallback? onTap;
  final bool filled;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: filled ? AppColors.surface : Colors.transparent,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
          child: Row(
            children: [
              Icon(icon, size: 21, color: AppColors.accent),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(label, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
                    const SizedBox(height: 3),
                    Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45))),
                  ],
                ),
              ),
              Icon(PhosphorIconsRegular.caretRight, size: 15, color: AppColors.textMuted(0.35)),
            ],
          ),
        ),
      ),
    );
  }
}

class QuickAction extends StatelessWidget {
  const QuickAction({super.key, required this.icon, required this.label, this.onTap, this.filled = false});
  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final bool filled;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Material(
        color: filled ? AppColors.surface : Colors.transparent,
        borderRadius: BorderRadius.circular(10),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(10),
          child: Container(
            padding: const EdgeInsets.fromLTRB(4, 12, 4, 10),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.neutral800)),
            child: Column(
              children: [
                Icon(icon, size: 20, color: AppColors.accent),
                const SizedBox(height: 7),
                Text(label, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 9.5, height: 1.2, color: AppColors.textMuted(0.7))),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class KpiTile extends StatelessWidget {
  const KpiTile({super.key, required this.label, required this.value, required this.sub});
  final String label;
  final String value;
  final String sub;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label.toUpperCase(), maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10, letterSpacing: 0.8, height: 1.3, color: AppColors.textMuted(0.5))),
          const SizedBox(height: 8),
          Text(value, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w500, letterSpacing: -0.5, height: 1.1)),
          const SizedBox(height: 3),
          Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, color: AppColors.accent)),
        ],
      ),
    );
  }
}
