import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../models/models.dart';
import '../../sheets/info_sheets.dart';
import '../../sheets/misc_sheets.dart';
import '../../sheets/otp_sheet.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

const _kJobFlowLabels = ['Assigned', 'Reached', 'In progress', 'Closed'];
const _kJobFlowIcons = [
  PhosphorIconsRegular.clipboardText,
  PhosphorIconsRegular.mapPin,
  PhosphorIconsRegular.wrench,
  PhosphorIconsRegular.checkCircle,
];

class JobDetailScreen extends StatelessWidget {
  const JobDetailScreen({super.key, required this.jobId});
  final String jobId;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final j = state.jobById(jobId);
    final isEngineer = state.role == AppRole.engineer;
    final flowIndex = kJobFlow.indexOf(j.status);

    return Scaffold(
      appBar: AppHeader(
        title: j.ticket,
        subtitle: '${j.name} · ${j.slot}',
        actions: [ScIconButton(icon: PhosphorIconsRegular.shareNetwork, onTap: () => _share(context, state, j))],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              ScTag.job(j.status),
              ScTag(j.priority.label, bg: AppColors.neutral900, fg: j.priority.color, small: true),
              ScTag(j.amc ? 'AMC covered' : (j.charge == 0 ? 'Charge TBD' : '₹${j.charge}'), bg: AppColors.neutral900, fg: AppColors.textMuted(0.6), small: true),
            ],
          ),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
            child: Text(j.problem, style: const TextStyle(fontSize: 13, height: 1.5)),
          ),
          const SizedBox(height: 20),
          FlowStepper(labels: _kJobFlowLabels, icons: _kJobFlowIcons, currentIndex: flowIndex.clamp(0, 3)),
          const SizedBox(height: 20),
          Material(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(AppRadius.md),
            child: InkWell(
              onTap: () => state.showToast('Opening maps to ${j.name}', icon: Icons.map_outlined),
              borderRadius: BorderRadius.circular(AppRadius.md),
              child: Container(
                height: 110,
                decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                child: Stack(
                  children: [
                    Positioned.fill(child: CustomPaint(painter: _MapPainter())),
                    Positioned(
                      left: 12,
                      bottom: 10,
                      child: Text('${j.km} km · ${j.slot}', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w500)),
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 20),
          if (isEngineer) ..._engineerActions(context, state, j) else ..._staffActions(context, state, j),
          const SizedBox(height: 26),
          const SectionLabel('Ticket details'),
          FactCard(rows: [
            FactRow(k: 'Customer', v: j.name),
            FactRow(k: 'Phone', v: j.phone),
            FactRow(k: 'Address', v: j.addr),
            FactRow(k: 'Engineer', v: j.engineer ?? 'Unassigned'),
            FactRow(k: 'Slot', v: j.slot),
            FactRow(k: 'Charge', v: j.charge == 0 ? (j.amc ? 'AMC covered' : 'To be decided') : '₹${j.charge}'),
          ]),
        ],
      ),
    );
  }

  List<Widget> _engineerActions(BuildContext context, AppState state, Job j) {
    if (j.status == JobStatus.closed) {
      return [
        ScButton(label: 'Job card PDF', icon: PhosphorIconsRegular.filePdf, kind: ScButtonKind.secondary, expand: true, onTap: () => showPdfSheet(context, name: '${j.ticket} job card', toast: (m) => state.showToast(m))),
      ];
    }
    final idx = kJobFlow.indexOf(j.status);
    final next = idx == -1 ? kJobFlow.first : (idx + 1 < kJobFlow.length ? kJobFlow[idx + 1] : null);
    return [
      ScButton(
        label: next == JobStatus.closed ? 'Close with customer OTP' : 'Mark ${next?.label ?? 'assigned'}',
        icon: next == JobStatus.closed ? PhosphorIconsRegular.password : PhosphorIconsRegular.arrowsClockwise,
        expand: true,
        onTap: next == null
            ? null
            : next == JobStatus.closed
                ? () => showOtpSheet(context, phone: j.phone, itemCount: 1, onVerified: (note) => state.advanceJob(j.id, JobStatus.closed, note: note))
                : () => state.advanceJob(j.id, next),
      ),
      const SizedBox(height: 9),
      ScButton(label: 'Navigate · ${j.km} km', icon: PhosphorIconsRegular.navigationArrow, kind: ScButtonKind.secondary, expand: true, onTap: () => state.showToast('Opening maps to ${j.name}')),
      const SizedBox(height: 9),
      ScButton(label: 'Escalate to the firm', icon: PhosphorIconsRegular.warningOctagon, kind: ScButtonKind.danger, expand: true, onTap: () => state.escalateJob(j.id)),
    ];
  }

  List<Widget> _staffActions(BuildContext context, AppState state, Job j) {
    return [
      ScButton(
        label: j.engineer == null ? 'Assign an engineer' : 'Reassign engineer',
        icon: PhosphorIconsRegular.engine,
        expand: true,
        onTap: () => showAssignSheet(context, engineers: state.team.where((t) => t.role == TeamRole.engineer).toList(), onPick: (e) => state.assignJob(j.id, e.name)),
      ),
      const SizedBox(height: 9),
      ScButton(label: 'Call the customer', icon: PhosphorIconsRegular.phoneCall, kind: ScButtonKind.secondary, expand: true, onTap: () => state.showToast('Calling ${j.name}')),
    ];
  }

  void _share(BuildContext context, AppState state, Job j) {
    showShareSheet(
      context,
      subject: '${j.ticket} · ${j.status.label}',
      preview: '${j.ticket} for ${j.name} is now "${j.status.label}". — SmartCare',
      onSend: (t) => state.showToast('Sent to $t'),
    );
  }
}

class _MapPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final grid = Paint()
      ..color = AppColors.neutral900
      ..strokeWidth = 1;
    for (double x = 0; x < size.width; x += 22) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), grid);
    }
    for (double y = 0; y < size.height; y += 22) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), grid);
    }
    final pin = Paint()..color = AppColors.accent;
    canvas.drawCircle(Offset(size.width * 0.62, size.height * 0.42), 5, pin);
    final dot = Paint()..color = AppColors.textMuted(0.5);
    canvas.drawCircle(Offset(size.width * 0.22, size.height * 0.7), 4, dot);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
