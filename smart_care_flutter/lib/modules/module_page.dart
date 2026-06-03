part of '../main.dart';

class ModulePage extends StatefulWidget {
  const ModulePage({
    super.key,
    required this.api,
    required this.module,
    required this.session,
  });
  final ApiClient api;
  final ApiModule module;
  final UserSession session;

  @override
  State<ModulePage> createState() => _ModulePageState();
}

class _ModulePageState extends State<ModulePage> {
  dynamic data;
  bool loading = true;
  String? error;
  String search = '';
  final query = TextEditingController();

  @override
  void initState() {
    super.initState();
    query.text = widget.module.defaultQuery ?? '';
    _load();
  }

  Future<void> _load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final path = fillTemplate(
        widget.module.listPath,
        widget.session,
        null,
      ).replaceAll('{query}', Uri.encodeQueryComponent(query.text.trim()));
      final result = await widget.api.request('GET', path);
      setState(() => data = result.data);
    } catch (e) {
      setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = normalizeItems(data);
    final filtered = items
        .where(
          (item) =>
              jsonEncode(item).toLowerCase().contains(search.toLowerCase()),
        )
        .toList();

    return RefreshIndicator(
      onRefresh: _load,
      child: CustomScrollView(
        slivers: [
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    runSpacing: 12,
                    children: [
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            widget.module.title,
                            style: const TextStyle(
                              fontSize: 26,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                          Text(
                            widget.module.description,
                            style: const TextStyle(color: Colors.white60),
                          ),
                        ],
                      ),
                      Wrap(
                        spacing: 8,
                        children: [
                          OutlinedButton.icon(
                            onPressed: _load,
                            icon: const Icon(Icons.refresh),
                            label: const Text('Refresh'),
                          ),
                          if (widget.module.createFields.isNotEmpty)
                            FilledButton.icon(
                              onPressed: () =>
                                  _openForm(null, widget.module.createAction),
                              style: FilledButton.styleFrom(
                                backgroundColor: red,
                              ),
                              icon: const Icon(Icons.add),
                              label: Text(widget.module.createLabel ?? 'New'),
                            ),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  if (widget.module.defaultQuery != null)
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: query,
                            decoration: InputDecoration(
                              labelText:
                                  widget.module.queryLabel ?? 'Search query',
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        FilledButton(
                          onPressed: _load,
                          child: const Icon(Icons.search),
                        ),
                      ],
                    ),
                  const SizedBox(height: 12),
                  TextField(
                    onChanged: (v) => setState(() => search = v),
                    decoration: const InputDecoration(
                      prefixIcon: Icon(Icons.filter_alt),
                      labelText: 'Filter visible records',
                    ),
                  ),
                  const SizedBox(height: 12),
                  SummaryStrip(items: items, module: widget.module),
                  if (error != null)
                    ErrorPanel(message: error!, onRetry: _load),
                  if (loading)
                    const Padding(
                      padding: EdgeInsets.all(32),
                      child: Center(child: CircularProgressIndicator()),
                    ),
                  if (!loading && error == null && filtered.isEmpty)
                    const EmptyPanel(),
                ],
              ),
            ),
          ),
          if (!loading && error == null)
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
              sliver: SliverList.separated(
                itemCount: filtered.length,
                separatorBuilder: (_, _) => const SizedBox(height: 10),
                itemBuilder: (context, i) => DataCard(
                  item: filtered[i],
                  module: widget.module,
                  session: widget.session,
                  onAction: (action) => _runAction(action, filtered[i]),
                  onEdit: widget.module.editAction == null
                      ? null
                      : () => _openForm(filtered[i], widget.module.editAction!),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Future<void> _openForm(Map<String, dynamic>? item, ApiAction action) async {
    if (widget.module.createFields.any(
      (field) => field.key == 'servicedProducts',
    )) {
      final body = await showDialog<Map<String, dynamic>>(
        context: context,
        builder: (context) => ProductRequestDialog(
          api: widget.api,
          module: widget.module,
          session: widget.session,
          initialItem: item,
        ),
      );
      if (body != null) {
        await _send(action, item, body);
      }
      return;
    }

    final values = <String, TextEditingController>{};
    for (final field in widget.module.createFields) {
      values[field.key] = TextEditingController(
        text: item == null
            ? field.defaultValue ?? ''
            : '${valueOf(item, field.key) ?? ''}',
      );
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(
          item == null
              ? (widget.module.createLabel ?? 'Create')
              : 'Edit ${widget.module.shortTitle}',
        ),
        content: SizedBox(
          width: 460,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final field in widget.module.createFields) ...[
                  TextField(
                    controller: values[field.key],
                    minLines: field.multiline ? 3 : 1,
                    maxLines: field.multiline ? 6 : 1,
                    keyboardType: field.number
                        ? TextInputType.number
                        : TextInputType.text,
                    decoration: InputDecoration(labelText: field.label),
                  ),
                  const SizedBox(height: 10),
                ],
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Submit'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    final body = <String, dynamic>{};
    for (final field in widget.module.createFields) {
      final text = values[field.key]!.text.trim();
      body[field.key] = field.number ? num.tryParse(text) ?? 0 : text;
    }
    await _send(action, item, body);
  }

  Future<void> _runAction(ApiAction action, Map<String, dynamic> item) async {
    if (action.openUrlField != null) {
      final url = valueOf(item, action.openUrlField!)?.toString();
      if (url != null && url.isNotEmpty) {
        if (mounted) showSnack(context, url);
      }
      return;
    }
    if (action.bodyFields.isEmpty && action.method == 'DELETE') {
      await _send(action, item, null);
      return;
    }
    final bodyText = TextEditingController(
      text: prettyJson(action.bodyTemplate ?? <String, dynamic>{}),
    );
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(action.label),
        content: SizedBox(
          width: 520,
          child: TextField(
            controller: bodyText,
            minLines: 8,
            maxLines: 18,
            decoration: const InputDecoration(labelText: 'JSON body'),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Send'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await _send(
        action,
        item,
        bodyText.text.trim().isEmpty ? null : jsonDecode(bodyText.text),
      );
    } catch (e) {
      if (mounted) {
        showSnack(context, 'Invalid JSON or request failed: $e', error: true);
      }
    }
  }

  Future<void> _send(
    ApiAction action,
    Map<String, dynamic>? item,
    Object? body,
  ) async {
    try {
      final path = fillTemplate(action.path, widget.session, item);
      await widget.api.request(action.method, path, body: body);
      if (mounted) showSnack(context, '${action.label} completed.');
      await _load();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    }
  }
}
