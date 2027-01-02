import 'package:flutter/material.dart';

import '../core/status_forms.dart';
import '../core/status_rules.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';

/// The parts the "update status" sheet and the entry editor share. Each one writes what is typed straight into the
/// [StatusForm] and calls `onChanged`, so the sheet can redraw the totals and the bill.

/// A text box for one value of a form. It follows the value when the form changes it (a prefill, a switch).
class FormTextField extends StatefulWidget {
  const FormTextField({super.key, required this.label, required this.value, required this.onChanged, this.hint, this.maxLines = 1, this.amount = false, this.phone = false, this.number = false, this.scan = false});
  final String label;
  final String value;
  final ValueChanged<String> onChanged;
  final String? hint;
  final int maxLines;
  final bool amount;
  final bool phone;
  final bool number;
  final bool scan;

  @override
  State<FormTextField> createState() => _FormTextFieldState();
}

class _FormTextFieldState extends State<FormTextField> {
  late final _controller = TextEditingController(text: widget.value);

  @override
  void didUpdateWidget(FormTextField old) {
    super.didUpdateWidget(old);
    if (widget.value != _controller.text) _controller.text = widget.value;
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ScField(
        label: widget.label,
        controller: _controller,
        hint: widget.hint,
        maxLines: widget.maxLines,
        scan: widget.scan,
        keyboardType: widget.amount ? const TextInputType.numberWithOptions(decimal: true) : (widget.phone ? TextInputType.phone : (widget.number ? TextInputType.number : null)),
        onChanged: widget.onChanged,
      );
}

/// One choice of a few, drawn as a pill.
class ChoicePill extends StatelessWidget {
  const ChoicePill(this.label, {super.key, required this.selected, this.onTap});
  final String label;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(20),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(border: Border.all(color: selected ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
            child: Text(label, style: TextStyle(fontSize: 12, color: onTap == null ? AppColors.textMuted(0.35) : (selected ? AppColors.accent : AppColors.text))),
          ),
        ),
      ),
    );
  }
}

/// A tick with its words. [onTap] null: it cannot be changed here.
class FormTick extends StatelessWidget {
  const FormTick(this.label, {super.key, required this.value, this.onTap});
  final String label;
  final bool value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      checked: value,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.sm),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(
            children: [
              Icon(value ? PhosphorIconsFill.checkSquare : PhosphorIconsRegular.square, size: 18, color: onTap == null ? AppColors.textMuted(0.35) : (value ? AppColors.accent : AppColors.textMuted(0.5))),
              const SizedBox(width: 9),
              Expanded(child: Text(label, style: TextStyle(fontSize: 13, color: onTap == null ? AppColors.textMuted(0.45) : AppColors.text))),
            ],
          ),
        ),
      ),
    );
  }
}

/// A titled box around one question of the form.
class FormBox extends StatelessWidget {
  const FormBox({super.key, required this.title, required this.children, this.note});
  final String title;
  final String? note;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: AppColors.bg, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(title, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
          if (note != null) Padding(padding: const EdgeInsets.only(top: 5), child: FormHint(note!)),
          const SizedBox(height: 10),
          ...children,
        ],
      ),
    );
  }
}

class FormHint extends StatelessWidget {
  const FormHint(this.text, {super.key, this.warning = false});
  final String text;
  final bool warning;

  @override
  Widget build(BuildContext context) => Text(text, style: TextStyle(fontSize: 11.5, height: 1.4, color: warning ? AppColors.warning : AppColors.textMuted(0.6)));
}

const _gap = SizedBox(height: 11);

/// Picks one of many: a search box over a short list, so a firm with many entries can still find one.
class SearchPicker extends StatefulWidget {
  const SearchPicker({super.key, required this.options, required this.selectedId, required this.onPick, required this.hint, required this.emptyText});
  final List<({String id, String label})> options;
  final String selectedId;
  final ValueChanged<String> onPick;
  final String hint;
  final String emptyText;

  @override
  State<SearchPicker> createState() => _SearchPickerState();
}

class _SearchPickerState extends State<SearchPicker> {
  static const _most = 6;
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final words = _search.text.trim().toLowerCase();
    final matches = widget.options.where((o) => o.label.toLowerCase().contains(words)).toList();
    final shown = matches.take(_most).toList();
    // The choice stays in view whatever is searched for.
    final chosen = widget.options.where((o) => o.id == widget.selectedId).firstOrNull;
    if (chosen != null && !shown.contains(chosen)) shown.insert(0, chosen);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (widget.options.length > _most) ...[
          ScSearchBar(controller: _search, hint: widget.hint, onChanged: (_) => setState(() {})),
          const SizedBox(height: 6),
        ],
        if (matches.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: FormHint(widget.emptyText)),
        for (final o in shown)
          Semantics(
            selected: o.id == widget.selectedId,
            child: InkWell(
              onTap: () => widget.onPick(o.id),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 9),
                child: Row(children: [
                  Icon(o.id == widget.selectedId ? PhosphorIconsFill.checkCircle : PhosphorIconsRegular.circle, size: 17, color: o.id == widget.selectedId ? AppColors.accent : AppColors.textMuted(0.4)),
                  const SizedBox(width: 9),
                  Expanded(child: Text(o.label, style: const TextStyle(fontSize: 13))),
                ]),
              ),
            ),
          ),
        if (matches.length > _most) FormHint('${matches.length - _most} more. Type to find one.'),
      ],
    );
  }
}

/// The service center a unit goes to: a saved one, or a new one.
class ServiceCenterFields extends StatelessWidget {
  const ServiceCenterFields({super.key, required this.form, required this.centers, required this.centersOn, required this.onChanged, this.title = 'Send to service center', this.savesNew = true});
  final StatusForm form;
  final List<Map> centers;

  /// The firm has saved service centers. Off: typed entry only.
  final bool centersOn;
  final VoidCallback onChanged;
  final String title;

  /// False in the entry editor: a center typed there is written on the entry only.
  final bool savesNew;

  @override
  Widget build(BuildContext context) {
    final c = form.center;
    final selected = centers.where((s) => centerId(s) == c.selectedId).firstOrNull;
    return FormBox(
      title: title,
      children: [
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (centersOn)
            ChoicePill('Saved service center',
                selected: c.registered,
                onTap: centers.isEmpty
                    ? null
                    : () {
                        c.registered = true;
                        onChanged();
                      }),
          ChoicePill(centersOn && savesNew ? 'New service center' : 'Type it here', selected: !c.registered, onTap: () {
            if (c.registered) form.center = toNewServiceCenter(c, centers);
            onChanged();
          }),
        ]),
        _gap,
        if (c.registered) ...[
          SearchPicker(
            options: [for (final s in centers) (id: centerId(s), label: '${s['name'] ?? ''}${'${s['phone'] ?? ''}'.isEmpty ? '' : ' (${s['phone']})'}')],
            selectedId: c.selectedId,
            hint: 'Search service centers',
            emptyText: 'No saved service center matches.',
            onPick: (id) {
              c.selectedId = id;
              onChanged();
            },
          ),
          if (selected != null && '${selected['address'] ?? ''}'.isNotEmpty) FormHint('${selected['address']}'),
        ] else ...[
          if (centersOn && savesNew) ...[const FormHint('It will be saved so you can pick it next time.'), _gap],
          FormTextField(label: 'Service center name *', value: c.name, onChanged: (v) => _set(() => c.name = v)),
          _gap,
          FormTextField(label: 'Phone', value: c.phone, phone: true, onChanged: (v) => _set(() => c.phone = v)),
          _gap,
          FormTextField(label: 'Address', value: c.address, maxLines: 2, onChanged: (v) => _set(() => c.address = v)),
        ],
      ],
    );
  }

  void _set(VoidCallback write) {
    write();
    onChanged();
  }
}

/// Who carries the unit: out to the service center, or back.
class CarrierFields extends StatelessWidget {
  const CarrierFields({super.key, required this.form, required this.outbound, required this.onChanged, this.note});
  final StatusForm form;
  final bool outbound;
  final VoidCallback onChanged;
  final String? note;

  void _set(VoidCallback write) {
    write();
    onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final f = form;
    return FormBox(
      title: outbound ? 'How is it being sent' : 'How did it come back',
      note: note,
      children: [
        Wrap(spacing: 8, runSpacing: 8, children: [
          ChoicePill('Courier', selected: !f.handCarry, onTap: () => _set(() => f.handCarry = false)),
          ChoicePill('Hand carry', selected: f.handCarry, onTap: () => _set(() => f.handCarry = true)),
        ]),
        _gap,
        if (f.handCarry)
          FormTextField(label: 'Person name *', value: f.personName, hint: outbound ? 'Who is taking the unit?' : 'Who brought the unit back?', onChanged: (v) => _set(() => f.personName = v))
        else ...[
          FormTextField(label: 'Courier name', value: f.courierName, hint: 'e.g. DTDC / BlueDart', onChanged: (v) => _set(() => f.courierName = v)),
          _gap,
          FormTextField(label: outbound ? 'Docket / tracking no.' : 'Return docket no.', value: f.docketNumber, onChanged: (v) => _set(() => f.docketNumber = v)),
        ],
        _gap,
        FormTextField(label: outbound ? 'Courier / carrying charge (₹)' : 'Return courier / carrying charge (₹)', value: f.courierCharge, amount: true, hint: '0', onChanged: (v) => _set(() => f.courierCharge = v)),
      ],
    );
  }
}

/// Parts and services with their cost, and the total.
class RepairLinesFields extends StatelessWidget {
  const RepairLinesFields({super.key, required this.form, required this.title, required this.onChanged, this.hint, this.totalLabel = 'Total'});
  final StatusForm form;
  final String title;
  final String? hint;
  final String totalLabel;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final lines = form.lines;
    return FormBox(
      title: title,
      note: hint,
      children: [
        for (final line in lines)
          Padding(
            key: ObjectKey(line),
            padding: const EdgeInsets.only(bottom: 9),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  flex: 5,
                  child: FormTextField(label: 'Part / service', value: line.name, hint: 'e.g. Fan motor', onChanged: (v) {
                    line.name = v;
                    onChanged();
                  }),
                ),
                const SizedBox(width: 8),
                Expanded(
                  flex: 3,
                  child: FormTextField(label: 'Cost (₹)', value: line.cost, amount: true, hint: '0', onChanged: (v) {
                    line.cost = v;
                    onChanged();
                  }),
                ),
                IconButton(
                  tooltip: 'Remove line',
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(PhosphorIconsRegular.trash, size: 16, color: AppColors.dangerText),
                  onPressed: () {
                    lines.remove(line);
                    onChanged();
                  },
                ),
              ],
            ),
          ),
        ScButton(
          label: 'Add part / service',
          icon: PhosphorIconsRegular.plus,
          kind: ScButtonKind.secondary,
          dense: true,
          expand: true,
          onTap: () {
            lines.add(RepairLine());
            onChanged();
          },
        ),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: Text(totalLabel, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600))),
          Text(rupees(repairLinesTotal(lines)), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
        ]),
      ],
    );
  }
}

/// Customer or company, with what is suggested and why. A choice against the suggestion needs a reason.
class WhoPaysFields extends StatelessWidget {
  const WhoPaysFields({super.key, required this.form, required this.chargeTo, required this.defaultPayer, required this.hint, required this.reasonRequired, required this.label, required this.onChanged});
  final StatusForm form;

  /// Who pays as the form stands now: the pick, or what is suggested.
  final String chargeTo;
  final String defaultPayer;
  final String hint;
  final bool reasonRequired;
  final String label;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    void pick(String payer) {
      form.payer = payer;
      onChanged();
    }

    return FormBox(
      title: label,
      children: [
        Wrap(spacing: 8, runSpacing: 8, children: [
          ChoicePill('Customer pays', selected: chargeTo == 'customer', onTap: () => pick('customer')),
          ChoicePill('Company bears it (no charge)', selected: chargeTo == 'company', onTap: () => pick('company')),
        ]),
        const SizedBox(height: 8),
        FormHint('Suggested: ${defaultPayer == 'company' ? 'Company bears it' : 'Customer pays'}.${hint.isEmpty ? '' : ' $hint.'}'),
        if (chargeTo != defaultPayer) ...[
          _gap,
          FormTextField(
            label: 'Reason${reasonRequired ? ' *' : ''}',
            value: form.payerReason,
            hint: chargeTo == 'company' ? 'Why does the company bear it?' : 'Why does the customer pay?',
            onChanged: (v) {
              // Typing the reason settles the choice: later changes on the form no longer move it.
              form.payerReason = v;
              form.payer = chargeTo;
              onChanged();
            },
          ),
        ],
      ],
    );
  }
}

/// Damage found while repairing. Damage already marked on the unit stays ticked.
class DamageFoundFields extends StatelessWidget {
  const DamageFoundFields({super.key, required this.form, required this.unit, required this.onChanged});
  final StatusForm form;
  final Map? unit;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    Widget tick(String label, String key, bool value, void Function(bool) write) {
      final marked = isFlagSet(unit?[key]);
      return FormTick('$label${marked ? ' (already marked)' : ''}',
          value: marked || value,
          onTap: marked
              ? null
              : () {
                  write(!value);
                  onChanged();
                });
    }

    return FormBox(
      title: 'Damage found',
      children: [
        tick('Water damage', 'waterDamage', form.waterDamage, (v) => form.waterDamage = v),
        tick('Physical damage', 'physicalDamage', form.physicalDamage, (v) => form.physicalDamage = v),
        const SizedBox(height: 4),
        const FormHint('Tick what the engineer found. The unit is then marked, and charges may apply even in warranty.'),
      ],
    );
  }
}

/// Who takes the product: a person, or a courier.
class HandoverFields extends StatelessWidget {
  const HandoverFields({super.key, required this.form, required this.title, required this.onChanged, this.required = true});
  final StatusForm form;
  final String title;
  final bool required;
  final VoidCallback onChanged;

  void _set(VoidCallback write) {
    write();
    onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final f = form;
    final star = required ? ' *' : '';
    return FormBox(
      title: required ? title : '$title (optional)',
      children: [
        Wrap(spacing: 8, runSpacing: 8, children: [
          ChoicePill('A person collects it', selected: !f.sentByCourier, onTap: () => _set(() => f.sentByCourier = false)),
          ChoicePill('Sent by courier', selected: f.sentByCourier, onTap: () => _set(() => f.sentByCourier = true)),
        ]),
        _gap,
        if (!f.sentByCourier) ...[
          FormTextField(label: 'Name$star', value: f.receivedByName, hint: 'Who is taking it?', onChanged: (v) => _set(() => f.receivedByName = v)),
          _gap,
          FormTextField(label: 'Phone', value: f.receivedByPhone, phone: true, hint: 'Optional', onChanged: (v) => _set(() => f.receivedByPhone = v)),
        ] else ...[
          FormTextField(label: 'Courier name$star', value: f.handoverCourier, hint: 'e.g. DTDC / BlueDart', onChanged: (v) => _set(() => f.handoverCourier = v)),
          _gap,
          FormTextField(label: 'Docket / tracking no.', value: f.handoverDocket, hint: 'Optional', onChanged: (v) => _set(() => f.handoverDocket = v)),
        ],
      ],
    );
  }
}

/// Details staff name themselves. One with a plain name of its own keeps that name; only its value is edited.
class CustomDetailFields extends StatelessWidget {
  const CustomDetailFields({super.key, required this.form, required this.onChanged});
  final StatusForm form;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final fields = form.custom;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final field in fields)
          Padding(
            key: ObjectKey(field),
            padding: const EdgeInsets.only(bottom: 9),
            child: Builder(builder: (context) {
              final plainName = field.storedKey == null ? null : detailKeyLabel(field.storedKey!);
              return Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  if (plainName == null) ...[
                    Expanded(
                      child: FormTextField(label: 'Detail name', value: field.key, onChanged: (v) {
                        field.key = v;
                        onChanged();
                      }),
                    ),
                    const SizedBox(width: 8),
                  ],
                  Expanded(
                    child: FormTextField(label: plainName ?? 'Detail value', value: field.value, onChanged: (v) {
                      field.value = v;
                      onChanged();
                    }),
                  ),
                  IconButton(
                    tooltip: 'Remove detail',
                    visualDensity: VisualDensity.compact,
                    icon: const Icon(PhosphorIconsRegular.trash, size: 16, color: AppColors.dangerText),
                    onPressed: () {
                      fields.remove(field);
                      onChanged();
                    },
                  ),
                ],
              );
            }),
          ),
        ScButton(
          label: 'Add another detail',
          icon: PhosphorIconsRegular.plus,
          kind: ScButtonKind.secondary,
          dense: true,
          expand: true,
          onTap: () {
            fields.add(CustomField('', ''));
            onChanged();
          },
        ),
      ],
    );
  }
}

/// The bill of one unit, as the server worked it out (`bill-preview`).
class UnitBillCard extends StatelessWidget {
  const UnitBillCard({super.key, required this.bill, required this.onEditEntry});
  final Map bill;
  final ValueChanged<String> onEditEntry;

  @override
  Widget build(BuildContext context) {
    final lines = (bill['lines'] as List? ?? const []).whereType<Map>().toList();
    num amount(String key) => parseAmount(bill[key]);
    final showsReceived = bill['received'] != null && bill['balance'] != null;

    Widget total(String label, num value, {bool strong = false}) => Padding(
          padding: const EdgeInsets.only(top: 5),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(label, style: TextStyle(fontSize: strong ? 13 : 11.5, fontWeight: strong ? FontWeight.w600 : null, color: strong ? AppColors.text : AppColors.textMuted(0.65)))),
              const SizedBox(width: 10),
              Text(rupees(value), style: TextStyle(fontSize: strong ? 13 : 11.5, fontWeight: strong ? FontWeight.w600 : null, color: strong ? AppColors.text : AppColors.textMuted(0.65))),
            ],
          ),
        );

    return FormBox(
      title: 'Bill for this unit',
      children: [
        if (lines.isEmpty) const FormHint('No charges are recorded for this unit.'),
        for (final l in lines)
          Padding(
            padding: const EdgeInsets.only(bottom: 7),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${l['label'] ?? ''}${l['pending'] == true ? ' (being added now)' : ''}', style: const TextStyle(fontSize: 12.5)),
                      if ('${l['detail'] ?? ''}'.isNotEmpty) FormHint('${l['detail']}'),
                      if ('${l['editId'] ?? ''}'.isNotEmpty)
                        InkWell(
                          onTap: () => onEditEntry('${l['editId']}'),
                          child: const Padding(
                            padding: EdgeInsets.symmetric(vertical: 5),
                            child: Text('Edit', style: TextStyle(fontSize: 12, color: AppColors.accent)),
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Text('${l['amountText'] ?? ''}', style: TextStyle(fontSize: 12.5, color: l['payer'] == 'company' ? AppColors.textMuted(0.55) : AppColors.text)),
              ],
            ),
          ),
        const Divider(height: 12, color: AppColors.divider),
        total('Customer total', amount('customerTotal'), strong: true),
        if (amount('companyBorne') > 0) total('Borne by company', amount('companyBorne')),
        if (amount('overallEstimate') > 0) total('Additional service charge for the whole RMA (estimate)', amount('overallEstimate')),
        if (showsReceived) ...[
          if ((amount('rmaTotal') - amount('customerTotal')).abs() >= 0.005) total('Total for the whole RMA', amount('rmaTotal')),
          total('Received so far', amount('received')),
          total('Balance', amount('balance'), strong: true),
        ],
      ],
    );
  }
}
