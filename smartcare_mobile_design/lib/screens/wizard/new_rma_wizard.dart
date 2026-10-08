import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/models.dart';
import '../../sheets/form_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../rma/rma_detail_screen.dart';

const _kStepTitles = ['Who is it for', 'What came in', 'Bill & review'];

class NewRmaWizard extends StatefulWidget {
  const NewRmaWizard({super.key});
  @override
  State<NewRmaWizard> createState() => _NewRmaWizardState();
}

class _NewRmaWizardState extends State<NewRmaWizard> {
  int _step = 0;
  Contact? _contact;
  final List<WizardDraftUnit> _items = [];
  final _billRef = TextEditingController();
  bool _billCaptured = false;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();

    return Scaffold(
      appBar: AppHeader(title: 'New service request', subtitle: 'Step ${_step + 1} of 3 · ${_kStepTitles[_step]}'),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 0, 18, 14),
            child: Row(
              children: List.generate(3, (i) => Expanded(
                    child: Container(
                      height: 3,
                      margin: EdgeInsets.only(right: i == 2 ? 0 : 6),
                      decoration: BoxDecoration(color: i <= _step ? AppColors.accent : AppColors.neutral800, borderRadius: BorderRadius.circular(2)),
                    ),
                  )),
            ),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(18, 0, 18, 24),
              children: [
                if (_step == 0) _step0(state),
                if (_step == 1) _step1(state),
                if (_step == 2) _step2(state),
              ],
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(18, 0, 18, 14),
              child: Row(
                children: [
                  Expanded(
                    child: ScButton(
                      label: _step == 0 ? 'Cancel' : 'Back',
                      kind: ScButtonKind.secondary,
                      onTap: () {
                        if (_step == 0) {
                          Navigator.of(context).pop();
                        } else {
                          setState(() => _step--);
                        }
                      },
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    flex: 2,
                    child: ScButton(
                      label: _step == 0 ? 'Choose products' : (_step == 1 ? 'Bill & review' : 'Create the RMA'),
                      onTap: () => _next(context, state),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _next(BuildContext context, AppState state) {
    if (_step == 0) {
      if (_contact == null) {
        state.showToast('Pick who this is for', icon: Icons.touch_app_outlined);
        return;
      }
      setState(() => _step = 1);
    } else if (_step == 1) {
      if (_items.isEmpty) {
        state.showToast('Add at least one unit', icon: Icons.touch_app_outlined);
        return;
      }
      setState(() => _step = 2);
    } else {
      final rma = state.submitWizard(contact: _contact!, items: _items, billRef: _billRef.text.trim());
      Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: rma.id)));
    }
  }

  Widget _step0(AppState state) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ...state.contacts.map((c) => Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: RadioRow(
                label: '${c.name} — ${c.type == RmaOwnerType.customer ? 'Customer' : 'Dealer'} · ${c.phone} · ${c.city}',
                selected: _contact?.id == c.id,
                onTap: () => setState(() => _contact = c),
              ),
            )),
        const SizedBox(height: 6),
        ScButton(
          label: 'Add a new walk-in contact',
          icon: PhosphorIconsRegular.userPlus,
          kind: ScButtonKind.secondary,
          expand: true,
          onTap: () => showNewMemberSheet(
            context,
            title: 'Add a walk-in contact',
            subtitle: 'Customer or dealer',
            submitLabel: 'Add contact',
            onCreate: (name, phone, role, area) {
              final c = Contact(id: 'k${DateTime.now().millisecondsSinceEpoch}', name: name, type: RmaOwnerType.customer, phone: phone, city: area);
              state.contacts.insert(0, c);
              setState(() => _contact = c);
            },
          ),
        ),
      ],
    );
  }

  Widget _step1(AppState state) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          height: 92,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: state.catalog.length,
            separatorBuilder: (_, _) => const SizedBox(width: 9),
            itemBuilder: (context, i) {
              final c = state.catalog[i];
              return Material(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(AppRadius.md),
                child: InkWell(
                  onTap: () => setState(() => _items.add(WizardDraftUnit(name: c.name, model: c.model))),
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: Container(
                    width: 140,
                    padding: const EdgeInsets.all(11),
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(children: [
                          Expanded(child: Text(c.brand, style: TextStyle(fontSize: 10, color: AppColors.textMuted(0.5)))),
                          const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
                        ]),
                        const Spacer(),
                        Text(c.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
        const SizedBox(height: 16),
        const SectionLabel('Units received'),
        if (_items.isEmpty)
          const EmptyState(icon: PhosphorIconsRegular.package, text: 'Tap a product above to add a unit')
        else
          ...List.generate(_items.length, (i) {
            final u = _items[i];
            return Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(child: Text('${u.name} · ${u.model}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500))),
                        IconButton(
                          visualDensity: VisualDensity.compact,
                          icon: const Icon(PhosphorIconsRegular.trash, size: 17, color: AppColors.dangerText),
                          onPressed: () => setState(() => _items.removeAt(i)),
                        ),
                      ],
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: Text(u.sn, style: TextStyle(fontSize: 12, fontFamily: 'monospace', color: AppColors.textMuted(0.6))),
                        ),
                        TextButton(
                          onPressed: () => setState(() => u.sn = 'C1148829${370 + i}'),
                          child: const Text('Scan', style: TextStyle(fontSize: 11.5, color: AppColors.accent)),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    TextField(
                      onChanged: (v) => u.prob = v,
                      style: const TextStyle(fontSize: 13),
                      decoration: InputDecoration(
                        isDense: true,
                        filled: true,
                        fillColor: AppColors.bg,
                        hintText: 'Describe the fault',
                        hintStyle: TextStyle(color: AppColors.textMuted(0.4)),
                        contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                        border: OutlineInputBorder(borderRadius: BorderRadius.circular(6), borderSide: const BorderSide(color: AppColors.divider)),
                      ),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        _warrChip('In warranty', u.warr, () => setState(() => u.warr = true)),
                        const SizedBox(width: 8),
                        _warrChip('Out of warranty', !u.warr, () => setState(() => u.warr = false)),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }),
      ],
    );
  }

  Widget _warrChip(String label, bool selected, VoidCallback onTap) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
          decoration: BoxDecoration(border: Border.all(color: selected ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
          child: Text(label, style: TextStyle(fontSize: 11, color: selected ? AppColors.accent : AppColors.textMuted(0.6))),
        ),
      ),
    );
  }

  Widget _step2(AppState state) {
    final inWarranty = _items.where((i) => i.warr).length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScField(label: 'Bill reference', controller: _billRef, hint: 'ZOL/25-26/8849'),
        const SizedBox(height: 14),
        ScButton(
          label: _billCaptured ? 'bill-${_billRef.text.isEmpty ? '0000' : _billRef.text.split('/').last}.jpg attached' : 'Photograph the purchase bill',
          icon: _billCaptured ? PhosphorIconsRegular.checkCircle : PhosphorIconsRegular.camera,
          kind: ScButtonKind.secondary,
          expand: true,
          onTap: () {
            setState(() => _billCaptured = true);
            state.showToast('Bill captured and attached');
          },
        ),
        const SizedBox(height: 22),
        const SectionLabel('Review'),
        FactCard(rows: [
          FactRow(k: _contact!.type == RmaOwnerType.dealer ? 'Dealer' : 'Customer', v: _contact!.name),
          FactRow(k: 'Items', v: '${_items.length}'),
          FactRow(k: 'Bill reference', v: _billRef.text.trim().isEmpty ? '—' : _billRef.text.trim()),
          FactRow(k: 'Bill photo', v: _billCaptured ? 'Attached' : 'Not attached'),
          FactRow(k: 'Warranty', v: '$inWarranty of ${_items.length} in warranty'),
          const FactRow(k: 'RMA code', v: 'Generated on submit'),
        ]),
      ],
    );
  }
}
