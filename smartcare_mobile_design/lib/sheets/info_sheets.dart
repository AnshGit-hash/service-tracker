import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import '../models/enums.dart';
import '../models/models.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';

Future<void> showUnitInfoSheet(
  BuildContext context, {
  required StockUnit unit,
  required VoidCallback? onOpenRma,
  required VoidCallback onMoveToChallan,
}) {
  return showScSheet(
    context,
    title: unit.sn,
    subtitle: '${unit.name} · ${unit.model}',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        FactRow(k: 'Location', v: unit.where),
        FactRow(k: 'Status', v: unit.status.label),
        FactRow(k: 'Linked RMA', v: unit.rma),
        FactRow(k: 'Model', v: unit.model),
        const SizedBox(height: 16),
        if (onOpenRma != null) ScButton(label: 'Open the RMA', icon: PhosphorIconsRegular.clipboardText, expand: true, onTap: onOpenRma),
        const SizedBox(height: 9),
        ScButton(label: 'Move to a challan', icon: PhosphorIconsRegular.truck, kind: ScButtonKind.secondary, expand: true, onTap: onMoveToChallan),
      ],
    ),
  );
}

Future<void> showMemberInfoSheet(
  BuildContext context, {
  required TeamMember member,
  required VoidCallback onToggleActive,
  required VoidCallback onResetPassword,
  required VoidCallback onCall,
}) {
  return showScSheet(
    context,
    title: member.name,
    subtitle: '${member.role == TeamRole.employee ? 'Employee' : 'Engineer'} · ${member.area}',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        FactRow(k: 'Phone', v: member.phone),
        FactRow(k: 'Status', v: member.active ? 'Active' : 'Inactive'),
        FactRow(k: 'Open jobs', v: '${member.open}'),
        const SizedBox(height: 16),
        ScButton(
          label: member.active ? 'Deactivate account' : 'Activate account',
          icon: member.active ? PhosphorIconsRegular.toggleLeft : PhosphorIconsRegular.toggleRight,
          kind: member.active ? ScButtonKind.danger : ScButtonKind.primary,
          expand: true,
          onTap: () { Navigator.of(context).pop(); onToggleActive(); },
        ),
        const SizedBox(height: 9),
        ScButton(label: 'Reset password', icon: PhosphorIconsRegular.lockKey, kind: ScButtonKind.secondary, expand: true, onTap: () { Navigator.of(context).pop(); onResetPassword(); }),
        const SizedBox(height: 9),
        ScButton(label: 'Call', icon: PhosphorIconsRegular.phoneCall, kind: ScButtonKind.secondary, expand: true, onTap: () { Navigator.of(context).pop(); onCall(); }),
      ],
    ),
  );
}

Future<void> showPreRmaInfoSheet(BuildContext context, {required PreRma p, required VoidCallback? onOpenRma}) {
  return showScSheet(
    context,
    title: p.code,
    subtitle: p.product,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        FactRow(k: 'Serial', v: p.sn),
        FactRow(k: 'Problem', v: p.prob),
        FactRow(k: 'Raised', v: p.at),
        FactRow(k: 'Status', v: p.status == PreRmaStatus.approved ? 'Approved' : 'Pending'),
        const SizedBox(height: 16),
        if (p.rma != null && onOpenRma != null)
          ScButton(label: 'Open ${p.rma}', icon: PhosphorIconsRegular.clipboardText, expand: true, onTap: onOpenRma)
        else
          ScButton(label: 'Show QR at the counter', icon: PhosphorIconsRegular.qrCode, expand: true, onTap: () => Navigator.of(context).pop()),
      ],
    ),
  );
}

Future<void> showPaymentInfoSheet(BuildContext context, {required Payment p, required void Function(String) toast}) {
  return showScSheet(
    context,
    title: '₹${p.amount}',
    subtitle: '${p.firm} · ${p.desc}',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        FactRow(k: 'Mode', v: p.mode),
        FactRow(k: 'Date', v: p.at),
        FactRow(k: 'Status', v: p.status == PaymentStatus.paid ? 'Paid' : 'Pending'),
        const SizedBox(height: 16),
        ScButton(label: 'Download receipt', icon: PhosphorIconsRegular.filePdf, expand: true, onTap: () { Navigator.of(context).pop(); toast('Receipt downloaded'); }),
      ],
    ),
  );
}

Future<void> showAssignSheet(BuildContext context, {required List<TeamMember> engineers, required void Function(TeamMember) onPick}) {
  return showScSheet(
    context,
    title: 'Assign an engineer',
    subtitle: '${engineers.length} available',
    child: Column(
      children: engineers.map((e) {
        return Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: MenuRow(
            icon: PhosphorIconsRegular.userGear,
            label: e.name + (e.active ? '' : ' (inactive)'),
            sub: e.area,
            onTap: () { Navigator.of(context).pop(); onPick(e); },
          ),
        );
      }).toList(),
    ),
  );
}
