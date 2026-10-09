import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../models/models.dart';
import '../../sheets/misc_sheets.dart';
import '../../sheets/otp_sheet.dart';
import '../../sheets/status_sheet.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

const _kFlowLabels = ['Logged', 'At centre', 'Repair', 'Ready', 'Delivered'];
const _kFlowIcons = [
  PhosphorIconsRegular.fileText,
  PhosphorIconsRegular.truck,
  PhosphorIconsRegular.wrench,
  PhosphorIconsRegular.package,
  PhosphorIconsRegular.checkCircle,
];

class RmaDetailScreen extends StatefulWidget {
  const RmaDetailScreen({super.key, required this.rmaId, this.anonymous = false});
  final String rmaId;
  final bool anonymous;

  @override
  State<RmaDetailScreen> createState() => _RmaDetailScreenState();
}

class _RmaDetailScreenState extends State<RmaDetailScreen> {
  final Set<String> _selected = {};

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final rma = state.rmaById(widget.rmaId);
    final status = rma.status;
    final units = rma.allUnits;
    final isCustomerView = widget.anonymous || state.role == AppRole.customer;
    final isServiceCentre = !isCustomerView && state.role == AppRole.serviceCenter;
    final selectableUnits = units.where((u) => _selected.contains(u.sn)).toList();

    return Scaffold(
      appBar: AppHeader(
        title: rma.rma,
        subtitle: '${rma.who} · ${rma.created}',
        actions: [
          ScIconButton(icon: PhosphorIconsRegular.filePdf, onTap: () => showPdfSheet(context, name: '${rma.rma} slip', toast: (m) => state.showToast(m))),
          ScIconButton(icon: PhosphorIconsRegular.shareNetwork, onTap: () => _share(context, rma, status)),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          Row(
            children: [
              ScTag.rma(status),
              const SizedBox(width: 10),
              Text('${units.length} item${units.length == 1 ? '' : 's'}', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))),
            ],
          ),
          if (status == RmaStatus.rejectedForService) ...[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: AppColors.dangerGround, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.dangerLine)),
              child: Row(
                children: [
                  const Icon(PhosphorIconsRegular.warningCircle, size: 18, color: AppColors.dangerText),
                  const SizedBox(width: 10),
                  Expanded(child: Text('Rejected for service — physical damage voids the warranty. The unit can be collected as-is.', style: TextStyle(fontSize: 12, color: AppColors.dangerFg, height: 1.4))),
                ],
              ),
            ),
          ],
          const SizedBox(height: 18),
          FlowStepper(labels: _kFlowLabels, icons: _kFlowIcons, currentIndex: status.flowIndex.clamp(0, 4)),
          const SizedBox(height: 22),
          const SectionLabel('Items'),
          ...rma.products.map((p) => _ProductBlock(
                product: p,
                selectable: !isCustomerView,
                selected: _selected,
                onToggle: (sn) => setState(() => _selected.contains(sn) ? _selected.remove(sn) : _selected.add(sn)),
              )),
          const SizedBox(height: 8),
          if (isCustomerView) ...[
            Row(children: [
              Expanded(child: ScButton(label: 'Share status on WhatsApp', icon: PhosphorIconsRegular.chatCircleDots, onTap: () => _share(context, rma, status))),
            ]),
            const SizedBox(height: 9),
            ScButton(
              label: 'Call the service desk',
              icon: PhosphorIconsRegular.phoneCall,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: () => state.showToast('Calling Zoel India · +91 712 2445566', icon: Icons.call_outlined),
            ),
          ] else if (isServiceCentre) ...[
            ScButton(
              label: 'Accept ${_selected.length} item(s)',
              icon: PhosphorIconsRegular.downloadSimple,
              expand: true,
              onTap: _selected.isEmpty
                  ? null
                  : () {
                      state.applyStatus(rma.id, _selected.toList(), RmaStatus.inHouseRepair, 'Accepted at ${rma.centre}, diagnosis started');
                      setState(() => _selected.clear());
                    },
            ),
            const SizedBox(height: 9),
            ScButton(
              label: 'Update centre status',
              icon: PhosphorIconsRegular.arrowsClockwise,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: _selected.isEmpty
                  ? null
                  : () => showStatusSheet(
                        context,
                        selectedCount: _selected.length,
                        isServiceCentre: true,
                        phone: rma.phone,
                        onApply: (s, note) {
                          state.applyStatus(rma.id, _selected.toList(), s, note);
                          setState(() => _selected.clear());
                        },
                        onOtpFlow: () {},
                      ),
            ),
          ] else ...[
            ScButton(
              label: 'Update ${_selected.length} item(s)',
              icon: PhosphorIconsRegular.arrowsClockwise,
              expand: true,
              onTap: _selected.isEmpty
                  ? null
                  : () => showStatusSheet(
                        context,
                        selectedCount: _selected.length,
                        isServiceCentre: false,
                        phone: rma.phone,
                        onApply: (s, note) {
                          state.applyStatus(rma.id, _selected.toList(), s, note);
                          setState(() => _selected.clear());
                        },
                        onOtpFlow: () => showOtpSheet(
                          context,
                          phone: rma.phone,
                          itemCount: _selected.length,
                          onVerified: (note) {
                            state.applyStatus(rma.id, _selected.toList(), RmaStatus.closed, note);
                            setState(() => _selected.clear());
                          },
                        ),
                      ),
            ),
            const SizedBox(height: 9),
            ScButton(
              label: 'Hand over with OTP',
              icon: PhosphorIconsRegular.password,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: () {
                final serials = selectableUnits.isNotEmpty ? _selected.toList() : units.map((u) => u.sn).toList();
                showOtpSheet(
                  context,
                  phone: rma.phone,
                  itemCount: serials.length,
                  onVerified: (note) {
                    state.applyStatus(rma.id, serials, RmaStatus.closed, note);
                    setState(() => _selected.clear());
                  },
                );
              },
            ),
          ],
          const SizedBox(height: 26),
          const SectionLabel('Request details'),
          FactCard(rows: [
            FactRow(k: rma.type == RmaOwnerType.dealer ? 'Dealer' : 'Customer', v: rma.who),
            FactRow(k: 'Phone', v: rma.phone),
            FactRow(k: 'Address', v: rma.addr),
            FactRow(k: 'Bill reference', v: rma.bill),
            FactRow(k: 'Logged by', v: rma.employee),
            FactRow(k: 'Service centre', v: rma.centre),
            FactRow(k: 'Service charge', v: rma.charge == 0 ? 'No charge' : '₹${rma.charge}'),
          ]),
          if (rma.bill != '—') ...[
            const SizedBox(height: 14),
            ScButton(
              label: 'Bill photo · ${rma.bill}',
              icon: PhosphorIconsRegular.imageSquare,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: () => showPdfSheet(context, name: 'Bill ${rma.bill}', toast: (m) => state.showToast(m)),
            ),
          ],
          const SizedBox(height: 26),
          const SectionLabel('Timeline'),
          _Timeline(entries: rma.timeline),
        ],
      ),
    );
  }

  void _share(BuildContext context, Rma rma, RmaStatus status) {
    showShareSheet(
      context,
      subject: '${rma.rma} · ${status.label}',
      preview: '${rma.rma} is now "${status.label}". ${rma.allUnits.length} item(s) · ${rma.centre == '—' ? 'at the workshop' : rma.centre}. — SmartCare',
      onSend: (target) => context.read<AppState>().showToast('Sent to $target'),
    );
  }
}

class _ProductBlock extends StatelessWidget {
  const _ProductBlock({required this.product, required this.selectable, required this.selected, required this.onToggle});
  final Product product;
  final bool selectable;
  final Set<String> selected;
  final void Function(String sn) onToggle;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 26,
                height: 26,
                decoration: BoxDecoration(color: AppColors.accent900, borderRadius: BorderRadius.circular(6)),
                alignment: Alignment.center,
                child: Text(product.brand.substring(0, 1), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppColors.accent400)),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: Text('${product.name} · ${product.model}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500)),
              ),
              Text('${product.items.length}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.4))),
            ],
          ),
          const SizedBox(height: 8),
          ...product.items.map((u) => Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: Material(
                  color: AppColors.surface,
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: InkWell(
                    onTap: selectable ? () => onToggle(u.sn) : null,
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    child: Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(AppRadius.md),
                        border: Border.all(color: selected.contains(u.sn) ? AppColors.accent : AppColors.neutral800),
                      ),
                      child: Row(
                        children: [
                          if (selectable) ...[
                            Icon(
                              selected.contains(u.sn) ? PhosphorIconsFill.checkSquare : PhosphorIconsRegular.square,
                              size: 17,
                              color: selected.contains(u.sn) ? AppColors.accent : AppColors.textMuted(0.4),
                            ),
                            const SizedBox(width: 10),
                          ],
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Text(u.sn, style: const TextStyle(fontSize: 12.5, fontFamily: 'monospace', letterSpacing: 0.3, fontWeight: FontWeight.w500)),
                                    const SizedBox(width: 8),
                                    ScTag.rma(u.status),
                                  ],
                                ),
                                const SizedBox(height: 5),
                                Text(u.prob, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
                                const SizedBox(height: 5),
                                Row(
                                  children: [
                                    ScTag(u.warr ? 'In warranty' : 'Out of warranty', bg: u.warr ? AppColors.neutral900 : AppColors.dangerGround, fg: u.warr ? AppColors.textMuted(0.6) : AppColors.dangerText, small: true),
                                    const Spacer(),
                                    Text(u.charge == 0 ? 'No charge' : '₹${u.charge}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              )),
        ],
      ),
    );
  }
}

class _Timeline extends StatelessWidget {
  const _Timeline({required this.entries});
  final List<TimelineEntry> entries;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: List.generate(entries.length, (i) {
        final e = entries[i];
        final isLast = i == entries.length - 1;
        return IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Column(
                children: [
                  Container(
                    width: 26,
                    height: 26,
                    decoration: BoxDecoration(shape: BoxShape.circle, color: AppColors.surface, border: Border.all(color: AppColors.neutral800)),
                    alignment: Alignment.center,
                    child: Icon(e.status.icon, size: 13, color: AppColors.accent),
                  ),
                  if (!isLast) Expanded(child: Container(width: 1.5, color: AppColors.neutral800)),
                ],
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Padding(
                  padding: EdgeInsets.only(bottom: isLast ? 0 : 18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(child: Text(e.status.label, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500))),
                          Text(e.at, style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(e.note, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6), height: 1.4)),
                      const SizedBox(height: 3),
                      Text('by ${e.by}', style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
                    ],
                  ),
                ),
              ),
            ],
          ),
        );
      }),
    );
  }
}
