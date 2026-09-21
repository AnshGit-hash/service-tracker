import 'package:flutter/material.dart';

import '../../core/challan_logistics.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';

/// What is being entered in a [LogisticsPanel]. Owns its text boxes, so what was typed is still there when
/// the panel is rebuilt (or the mode is switched and switched back).
class LogisticsController extends ChangeNotifier {
  bool _enabled = false;
  TravelMode _mode = TravelMode.courier;
  final courier = TextEditingController();
  final docket = TextEditingController();
  final person = TextEditingController();
  final charge = TextEditingController();

  bool get enabled => _enabled;
  TravelMode get mode => _mode;

  set enabled(bool v) {
    _enabled = v;
    notifyListeners();
  }

  set mode(TravelMode v) {
    _mode = v;
    notifyListeners();
  }

  LogisticsInput read() => LogisticsInput(enabled: _enabled, mode: _mode, courierName: courier.text, docketNumber: docket.text, personName: person.text, charge: charge.text);

  @override
  void dispose() {
    courier.dispose();
    docket.dispose();
    person.dispose();
    charge.dispose();
    super.dispose();
  }
}

/// The optional "courier / hand-carry details" section of Mark sent and Receive. Closed until asked for;
/// then the mode is chosen and the boxes change with it: a courier needs a name and docket number, a
/// person carrying it needs a name. A charge, if there is one, is split across [units].
class LogisticsPanel extends StatelessWidget {
  const LogisticsPanel({super.key, required this.controller, required this.units, this.forReturn = false});
  final LogisticsController controller;

  /// How many units the charge is split across.
  final int units;

  /// Wording for units coming back rather than going out.
  final bool forReturn;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: Listenable.merge([controller, controller.charge]),
      builder: (context, _) {
        final open = controller.enabled;
        final total = chargeOf(controller.charge.text);
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Material(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(AppRadius.md),
              child: InkWell(
                onTap: () => controller.enabled = !open,
                borderRadius: BorderRadius.circular(AppRadius.md),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                  decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: open ? AppColors.accent : AppColors.neutral800)),
                  child: Row(
                    children: [
                      Icon(PhosphorIconsRegular.truck, size: 18, color: open ? AppColors.accent : AppColors.textMuted(0.5)),
                      const SizedBox(width: 11),
                      Expanded(
                        child: Text(
                          '${open ? 'Hide' : 'Add'} ${forReturn ? 'return ' : ''}courier / hand-carry details${open && total > 0 ? ' · ₹${total.toStringAsFixed(2)}' : ''}',
                          style: const TextStyle(fontSize: 13),
                        ),
                      ),
                      Icon(open ? PhosphorIconsRegular.caretUp : PhosphorIconsRegular.caretDown, size: 15, color: AppColors.textMuted(0.5)),
                    ],
                  ),
                ),
              ),
            ),
            if (open) ...[
              const SizedBox(height: 10),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Optional. A courier charge is split across ${forReturn ? 'the ticked units' : 'all the units on the challan'} and added to each customer\'s balance.',
                      style: TextStyle(fontSize: 11.5, height: 1.45, color: AppColors.textMuted(0.55)),
                    ),
                    const SizedBox(height: 12),
                    Wrap(spacing: 8, runSpacing: 8, children: [
                      ChoiceChip(label: const Text('Via courier'), selected: controller.mode == TravelMode.courier, onSelected: (_) => controller.mode = TravelMode.courier),
                      ChoiceChip(label: Text(forReturn ? 'Hand carry (person who brought it)' : 'Hand carry (person taking it)'), selected: controller.mode == TravelMode.handCarry, onSelected: (_) => controller.mode = TravelMode.handCarry),
                    ]),
                    const SizedBox(height: 14),
                    if (controller.mode == TravelMode.courier) ...[
                      ScField(label: 'Courier name', controller: controller.courier, hint: 'e.g. DTDC / BlueDart', textCapitalization: TextCapitalization.words),
                      const SizedBox(height: 12),
                      ScField(label: forReturn ? 'Return docket / tracking no.' : 'Docket / tracking no.', controller: controller.docket, hint: 'e.g. DTDC123456', monospace: true, textCapitalization: TextCapitalization.characters, scan: true),
                      const SizedBox(height: 12),
                      ScField(label: 'Total courier charge (₹)', controller: controller.charge, hint: 'Split across the units', keyboardType: const TextInputType.numberWithOptions(decimal: true)),
                    ] else ...[
                      ScField(label: 'Person name *', controller: controller.person, hint: forReturn ? 'Who brought these back?' : 'Who is taking these?', textCapitalization: TextCapitalization.words),
                      const SizedBox(height: 12),
                      ScField(label: 'Any related charge (₹)', controller: controller.charge, hint: 'Optional', keyboardType: const TextInputType.numberWithOptions(decimal: true)),
                    ],
                    if (shareLine(total, units) case final share?) ...[
                      const SizedBox(height: 12),
                      InfoBanner(icon: PhosphorIconsRegular.divide, text: '$share, added to each customer\'s balance.'),
                    ],
                  ],
                ),
              ),
            ],
          ],
        );
      },
    );
  }
}

/// The wording when a person's name is needed and missing.
String handCarryNeedsName({required bool forReturn}) => forReturn ? 'Enter who brought these items back.' : 'Enter who is carrying these items to the service centre.';
