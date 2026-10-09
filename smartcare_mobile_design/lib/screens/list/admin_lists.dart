import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../models/models.dart';
import '../../sheets/form_sheets.dart';
import '../../sheets/info_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../info/info_page_screen.dart';
import 'list_shell.dart';

const _kTeamFilters = ['All', 'Employees', 'Engineers'];

/// FirmAdmin "Team" tab.
class TeamListScreen extends StatefulWidget {
  const TeamListScreen({super.key});
  @override
  State<TeamListScreen> createState() => _TeamListScreenState();
}

class _TeamListScreenState extends State<TeamListScreen> {
  final _query = TextEditingController();
  String _filter = 'All';

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.team.where((t) {
      return switch (_filter) {
        'Employees' => t.role == TeamRole.employee,
        'Engineers' => t.role == TeamRole.engineer,
        _ => true,
      };
    }).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) {
      list = list.where((t) => t.name.toLowerCase().contains(q) || t.area.toLowerCase().contains(q)).toList();
    }
    return ListShell(
      title: 'Team',
      subtitle: '${state.team.length} accounts',
      search: ScSearchBar(controller: _query, hint: 'Name or area', onChanged: (_) => setState(() {})),
      filters: FilterChips(options: _kTeamFilters, value: _filter, onChanged: (f) => setState(() => _filter = f)),
      rows: list.map((t) => ScListRow(
            title: t.name,
            sub: '${t.role == TeamRole.employee ? 'Employee' : 'Engineer'} · ${t.area}',
            tag: ScTag(t.active ? 'Active' : 'Inactive', bg: t.active ? AppColors.accent800 : AppColors.neutral900, fg: t.active ? AppColors.accent100 : AppColors.textMuted(0.5)),
            icon: PhosphorIconsRegular.briefcase,
            meta: '${t.open} open',
            onTap: () => showMemberInfoSheet(
              context,
              member: t,
              onToggleActive: () => state.toggleTeamActive(t.id),
              onResetPassword: () => state.showToast('Password reset link sent', icon: Icons.lock_outline),
              onCall: () => state.showToast('Calling ${t.name}', icon: Icons.call_outlined),
            ),
          )).toList(),
      emptyLabel: 'No team members match this filter.',
      emptyIcon: PhosphorIconsRegular.usersThree,
      fab: ScFab(
        icon: PhosphorIconsRegular.userPlus,
        onTap: () => showNewMemberSheet(context, onCreate: (name, phone, role, area) => state.addTeamMember(name: name, phone: phone, role: role, area: area)),
      ),
    );
  }
}

/// MasterAdmin "Firms" tab.
class FirmsListScreen extends StatefulWidget {
  const FirmsListScreen({super.key});
  @override
  State<FirmsListScreen> createState() => _FirmsListScreenState();
}

class _FirmsListScreenState extends State<FirmsListScreen> {
  final _query = TextEditingController();

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.firms.toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) {
      list = list.where((f) => f.name.toLowerCase().contains(q) || f.city.toLowerCase().contains(q)).toList();
    }
    return ListShell(
      title: 'Firms',
      subtitle: '${state.firms.length} subscribers',
      showBack: false,
      search: ScSearchBar(controller: _query, hint: 'Firm or city', onChanged: (_) => setState(() {})),
      rows: list.map((f) => ScListRow(
            title: f.name,
            sub: '${f.admin} · ${f.city}',
            tag: ScTag(
              f.status == FirmStatus.grace ? 'Grace period' : f.tier.label,
              bg: f.status == FirmStatus.grace ? AppColors.dangerGround : AppColors.accent800,
              fg: f.status == FirmStatus.grace ? AppColors.dangerText : AppColors.accent100,
            ),
            icon: f.status == FirmStatus.grace ? PhosphorIconsRegular.warning : PhosphorIconsRegular.calendarCheck,
            meta: '${f.used} / ${f.limit} requests · renews ${f.expiry}',
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => InfoPageScreen(kind: InfoPageKind.firm, id: f.id))),
          )).toList(),
      emptyLabel: 'No firms match this search.',
      emptyIcon: PhosphorIconsRegular.buildings,
    );
  }
}

/// MasterAdmin "Inquiries" tab.
class InquiriesListScreen extends StatefulWidget {
  const InquiriesListScreen({super.key});
  @override
  State<InquiriesListScreen> createState() => _InquiriesListScreenState();
}

class _InquiriesListScreenState extends State<InquiriesListScreen> {
  final _query = TextEditingController();

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.inquiries.toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) {
      list = list.where((i) => i.firm.toLowerCase().contains(q) || i.name.toLowerCase().contains(q) || i.city.toLowerCase().contains(q)).toList();
    }
    return ListShell(
      title: 'Registration inquiries',
      subtitle: '${state.inquiries.where((i) => i.status == InquiryStatus.pending).length} pending review',
      showBack: false,
      search: ScSearchBar(controller: _query, hint: 'Firm, person, city', onChanged: (_) => setState(() {})),
      rows: list.map((i) => ScListRow(
            title: i.firm,
            sub: '${i.name} · ${i.city}',
            tag: ScTag(
              i.status == InquiryStatus.pending ? 'Pending review' : 'Contacted',
              bg: i.status == InquiryStatus.pending ? AppColors.accent800 : AppColors.neutral900,
              fg: i.status == InquiryStatus.pending ? AppColors.accent100 : AppColors.textMuted(0.55),
            ),
            icon: PhosphorIconsRegular.tray,
            meta: '${i.tier.label} · ${i.at}',
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => InfoPageScreen(kind: InfoPageKind.inquiry, id: i.id))),
          )).toList(),
      emptyLabel: 'No inquiries match this search.',
      emptyIcon: PhosphorIconsRegular.tray,
    );
  }
}

/// MasterAdmin "Payments" tab.
class PaymentsListScreen extends StatefulWidget {
  const PaymentsListScreen({super.key});
  @override
  State<PaymentsListScreen> createState() => _PaymentsListScreenState();
}

class _PaymentsListScreenState extends State<PaymentsListScreen> {
  final _query = TextEditingController();

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.payments.toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) {
      list = list.where((p) => p.firm.toLowerCase().contains(q) || p.desc.toLowerCase().contains(q)).toList();
    }
    return ListShell(
      title: 'Transactions',
      subtitle: 'Subscription payments',
      showBack: false,
      search: ScSearchBar(controller: _query, hint: 'Firm or plan', onChanged: (_) => setState(() {})),
      rows: list.map((p) => ScListRow(
            title: '₹${p.amount}',
            sub: '${p.firm} · ${p.desc}',
            tag: ScTag(
              p.status == PaymentStatus.paid ? 'Paid' : 'Pending',
              bg: p.status == PaymentStatus.paid ? AppColors.accent800 : AppColors.neutral900,
              fg: p.status == PaymentStatus.paid ? AppColors.accent100 : AppColors.textMuted(0.55),
            ),
            icon: PhosphorIconsRegular.receipt,
            meta: '${p.mode} · ${p.at}',
            onTap: () => showPaymentInfoSheet(context, p: p, toast: (m) => state.showToast(m)),
          )).toList(),
      emptyLabel: 'No transactions match this search.',
      emptyIcon: PhosphorIconsRegular.wallet,
      fab: ScFab(
        icon: PhosphorIconsRegular.plus,
        onTap: () => showNewPaymentSheet(
          context,
          firmNames: state.firms.map((f) => f.name).toList(),
          onCreate: (firm, amount, mode) => state.recordPayment(firm: firm, amount: amount, mode: mode),
        ),
      ),
    );
  }
}
