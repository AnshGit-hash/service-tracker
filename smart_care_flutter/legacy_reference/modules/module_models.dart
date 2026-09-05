part of '../main.dart';

class ApiModule {
  const ApiModule({
    required this.title,
    required this.shortTitle,
    required this.description,
    required this.icon,
    required this.listPath,
    this.titleFields = const [],
    this.subtitleFields = const [],
    this.chipFields = const ['status'],
    this.actions = const [],
    this.createFields = const [],
    this.createAction = const ApiAction(
      label: 'Create',
      method: 'POST',
      path: '',
    ),
    this.editAction,
    this.createLabel,
    this.defaultQuery,
    this.queryLabel,
  });

  final String title;
  final String shortTitle;
  final String description;
  final IconData icon;
  final String listPath;
  final List<String> titleFields;
  final List<String> subtitleFields;
  final List<String> chipFields;
  final List<ApiAction> actions;
  final List<FormFieldSpec> createFields;
  final ApiAction createAction;
  final ApiAction? editAction;
  final String? createLabel;
  final String? defaultQuery;
  final String? queryLabel;
}

class ApiAction {
  const ApiAction({
    required this.label,
    required this.method,
    required this.path,
    this.icon = Icons.api,
    this.bodyTemplate,
    this.bodyFields = const ['json'],
    this.openUrlField,
  });

  final String label;
  final String method;
  final String path;
  final IconData icon;
  final Map<String, dynamic>? bodyTemplate;
  final List<String> bodyFields;
  final String? openUrlField;
}

class FormFieldSpec {
  const FormFieldSpec(
    this.key,
    this.label, {
    this.multiline = false,
    this.number = false,
    this.defaultValue,
  });
  final String key;
  final String label;
  final bool multiline;
  final bool number;
  final String? defaultValue;
}
