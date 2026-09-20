import 'package:flutter/material.dart';

import '../theme/app_theme.dart';
import 'common.dart';
import 'sheet_scaffold.dart';

/// One field in a [showDynamicFormSheet] form. Mirrors the original app's
/// `MasterField` — a compact, reusable way to describe simple create/edit
/// forms (Contacts, Products, Companies, Employees, Engineers, ...) without
/// hand-building a bespoke form widget for each resource.
class FieldSpec {
  const FieldSpec(
    this.key,
    this.label, {
    this.required = false,
    this.obscure = false,
    this.number = false,
    this.multiline = false,
    this.autofocus = false,
    this.options,
    this.hint,
  });

  final String key;
  final String label;
  final bool required;
  final bool obscure;
  final bool number;
  final bool multiline;

  /// Opens the keyboard on this field as soon as the sheet shows.
  final bool autofocus;
  final List<String>? options;
  final String? hint;
}

/// Shows a sheet built from [fields] and resolves to a `{key: value}` map
/// on submit, or `null` if dismissed. `initial` pre-fills controllers by
/// field key (values are always strings — callers coerce numbers/etc.).
Future<Map<String, String>?> showDynamicFormSheet(
  BuildContext context, {
  required String title,
  String? subtitle,
  required List<FieldSpec> fields,
  Map<String, String> initial = const {},
  String submitLabel = 'Save',
}) {
  final controllers = {for (final f in fields) f.key: TextEditingController(text: initial[f.key] ?? '')};
  final selected = {
    for (final f in fields)
      if (f.options != null) f.key: initial[f.key] ?? f.options!.first,
  };

  return showScSheet<Map<String, String>>(
    context,
    title: title,
    subtitle: subtitle,
    child: StatefulBuilder(builder: (context, setState) {
      String? error;
      return StatefulBuilder(builder: (context, setInner) {
        void trySubmit() {
          for (final f in fields) {
            if (f.required) {
              final val = f.options != null ? selected[f.key] : controllers[f.key]!.text.trim();
              if (val == null || val.isEmpty) {
                setInner(() => error = '${f.label} is required.');
                return;
              }
            }
          }
          Navigator.of(context).pop({
            for (final f in fields) f.key: f.options != null ? (selected[f.key] ?? '') : controllers[f.key]!.text.trim(),
          });
        }

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ...fields.map((f) => Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: f.options != null
                      ? _OptionField(field: f, value: selected[f.key]!, onChanged: (v) => setInner(() => selected[f.key] = v))
                      : ScField(
                          label: f.label + (f.required ? ' *' : ''),
                          controller: controllers[f.key],
                          obscure: f.obscure,
                          hint: f.hint,
                          maxLines: f.multiline ? 3 : 1,
                          autofocus: f.autofocus,
                        ),
                )),
            if (error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text(error!, style: const TextStyle(fontSize: 12, color: AppColors.dangerText)),
              ),
            ScButton(label: submitLabel, expand: true, onTap: trySubmit),
          ],
        );
      });
    }),
  );
}

class _OptionField extends StatelessWidget {
  const _OptionField({required this.field, required this.value, required this.onChanged});
  final FieldSpec field;
  final String value;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(field.label, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.65))),
        const SizedBox(height: 7),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: field.options!.map((o) {
            final sel = o == value;
            return Material(
              color: Colors.transparent,
              child: InkWell(
                onTap: () => onChanged(o),
                borderRadius: BorderRadius.circular(20),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                  decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                  child: Text(o, style: TextStyle(fontSize: 12, color: sel ? AppColors.accent : AppColors.text)),
                ),
              ),
            );
          }).toList(),
        ),
      ],
    );
  }
}
