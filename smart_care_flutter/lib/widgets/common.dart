import 'package:flutter/material.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import '../core/helpers.dart';
import '../theme/app_theme.dart';

/// The backend has several independent status vocabularies (RMA-level,
/// on-site, service-center item-level, transport-challan) — see
/// API_REFERENCE.md and CURRENT_ARCHITECTURE.md §6. Rather than a fixed
/// enum per domain, tag color is derived generically from the status
/// string's shape: a small set of "this is bad/terminal-negative" and
/// "this is a not-yet-started" keyword groups, everything else reads as
/// the brand-accent "in progress / positive" pill.
({Color bg, Color fg}) statusPalette(String status) {
  final s = status.toLowerCase();
  const negative = ['reject', 'cancel', 'inactive', 'unrepairable', 'fail', 'overdue', 'escalat', 'grace', 'expired'];
  const neutral = ['open', 'pending', 'unassigned', 'draft', 'available'];
  if (negative.any(s.contains)) return (bg: AppColors.dangerGround, fg: AppColors.dangerText);
  if (neutral.any(s.contains)) return (bg: AppColors.neutral900, fg: AppColors.textMuted(0.55));
  return (bg: AppColors.accent800, fg: AppColors.accent100);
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
        style: TextStyle(fontSize: 10, letterSpacing: 1.2, color: AppColors.textMuted(0.45), fontWeight: FontWeight.w600),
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
  factory ScTag.status(String rawStatus, {bool small = false}) {
    final palette = statusPalette(rawStatus);
    return ScTag(labelize(rawStatus), bg: palette.bg, fg: palette.fg, small: small);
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
            alignment: Alignment.center,
            child: child,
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
              ScIconButton(icon: PhosphorIconsRegular.arrowLeft, onTap: () => Navigator.of(context).pop()),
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
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 9),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.divider, width: 1)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: width, child: Text(k, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45)))),
          const SizedBox(width: 12),
          Expanded(child: Text(v, textAlign: TextAlign.right, style: const TextStyle(fontSize: 12.5))),
        ],
      ),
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
    return Padding(
      padding: padding ?? const EdgeInsets.symmetric(vertical: 56),
      child: Column(
        children: [
          Icon(icon, size: 30, color: AppColors.textMuted(0.4)),
          const SizedBox(height: 12),
          Text(text, textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.4))),
        ],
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
  });

  final String title;
  final String sub;
  final Widget tag;
  final IconData icon;
  final String meta;
  final String? flag;
  final VoidCallback? onTap;
  final Widget? leading;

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
                        Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500, letterSpacing: -0.1)),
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
  const FilterChips({super.key, required this.options, required this.value, required this.onChanged});
  final List<String> options;
  final String value;
  final ValueChanged<String> onChanged;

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
                child: Text(o, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: selected ? AppColors.accent : AppColors.text)),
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
  const ScField({super.key, required this.label, this.controller, this.hint, this.obscure = false, this.monospace = false, this.maxLines = 1, this.textCapitalization = TextCapitalization.none, this.onChanged});
  final String label;
  final TextEditingController? controller;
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
          obscureText: obscure,
          maxLines: maxLines,
          textCapitalization: textCapitalization,
          onChanged: onChanged,
          style: TextStyle(fontSize: 14.5, color: AppColors.text, fontFamily: monospace ? 'monospace' : null),
          decoration: InputDecoration(
            isDense: true,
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
  const OfflineBar({super.key, required this.count, required this.onTap});
  final int count;
  final VoidCallback onTap;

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
                Icon(PhosphorIconsRegular.cloudSlash, size: 16, color: AppColors.accent400),
                const SizedBox(width: 9),
                Expanded(
                  child: RichText(
                    overflow: TextOverflow.ellipsis,
                    text: TextSpan(
                      style: const TextStyle(fontSize: 11.5, height: 1.35, color: AppColors.text),
                      children: [
                        const TextSpan(text: 'Offline — '),
                        TextSpan(text: '$count waiting to sync', style: TextStyle(color: AppColors.textMuted(0.55))),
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

/// The 5-step RMA / 4-step job progress stepper.
class FlowStepper extends StatelessWidget {
  const FlowStepper({super.key, required this.labels, required this.icons, required this.currentIndex});
  final List<String> labels;
  final List<IconData> icons;
  final int currentIndex;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: List.generate(labels.length, (i) {
        final done = i <= currentIndex;
        final isLast = i == labels.length - 1;
        return Expanded(
          child: Row(
            children: [
              Expanded(
                flex: 0,
                child: Column(
                  children: [
                    Container(
                      width: 28,
                      height: 28,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: done ? AppColors.accent : AppColors.surface,
                        border: Border.all(color: done ? AppColors.accent : AppColors.neutral800),
                      ),
                      alignment: Alignment.center,
                      child: Icon(icons[i], size: 14, color: done ? AppColors.bg : AppColors.textMuted(0.5)),
                    ),
                    const SizedBox(height: 6),
                    SizedBox(
                      width: 54,
                      child: Text(
                        labels[i],
                        textAlign: TextAlign.center,
                        maxLines: 2,
                        style: TextStyle(fontSize: 9, height: 1.2, color: done ? AppColors.text : AppColors.textMuted(0.4)),
                      ),
                    ),
                  ],
                ),
              ),
              if (!isLast)
                Expanded(
                  child: Container(
                    height: 1.5,
                    margin: const EdgeInsets.only(bottom: 22),
                    color: i < currentIndex ? AppColors.accent : AppColors.neutral800,
                  ),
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
                    Text(sn, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5, fontFamily: 'monospace', letterSpacing: 0.3, fontWeight: FontWeight.w500)),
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
  const QuickAction({super.key, required this.icon, required this.label, this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
            child: Column(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                  alignment: Alignment.center,
                  child: Icon(icon, size: 20, color: AppColors.accent),
                ),
                const SizedBox(height: 7),
                Text(label, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5, height: 1.2)),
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
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
          const SizedBox(height: 8),
          Text(value, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w500, letterSpacing: -0.3)),
          const SizedBox(height: 4),
          Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.45))),
        ],
      ),
    );
  }
}
