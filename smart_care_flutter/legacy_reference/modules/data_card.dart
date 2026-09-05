part of '../main.dart';

class DataCard extends StatelessWidget {
  const DataCard({
    super.key,
    required this.item,
    required this.module,
    required this.session,
    required this.onAction,
    this.onEdit,
  });
  final Map<String, dynamic> item;
  final ApiModule module;
  final UserSession session;
  final void Function(ApiAction action) onAction;
  final VoidCallback? onEdit;

  @override
  Widget build(BuildContext context) {
    final title =
        firstText(item, module.titleFields) ??
        item['rmaCode']?.toString() ??
        item['name']?.toString() ??
        item['ticketId']?.toString() ??
        item['id']?.toString() ??
        'Record';
    final subtitle = firstText(item, module.subtitleFields) ?? statusText(item);
    final chips = module.chipFields
        .map((f) => valueOf(item, f))
        .where((v) => v != null && '$v'.isNotEmpty)
        .map((v) => '$v')
        .toList();
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CircleAvatar(
                  backgroundColor: red.withValues(alpha: .18),
                  child: Icon(module.icon, color: Colors.redAccent),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: const TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      if (subtitle != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 3),
                          child: Text(
                            subtitle,
                            style: const TextStyle(color: Colors.white70),
                          ),
                        ),
                    ],
                  ),
                ),
                if (onEdit != null)
                  IconButton(
                    tooltip: 'Edit',
                    onPressed: onEdit,
                    icon: const Icon(Icons.edit),
                  ),
              ],
            ),
            if (chips.isNotEmpty) ...[
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: chips.map(StatusChip.new).toList(),
              ),
            ],
            const SizedBox(height: 12),
            KeyValueGrid(item: item),
            if (module.actions.isNotEmpty) ...[
              const Divider(height: 24),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: module.actions
                    .map(
                      (a) => OutlinedButton.icon(
                        onPressed: () => onAction(a),
                        icon: Icon(a.icon, size: 18),
                        label: Text(a.label),
                      ),
                    )
                    .toList(),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class KeyValueGrid extends StatelessWidget {
  const KeyValueGrid({super.key, required this.item, this.maxEntries = 10});
  final Map<String, dynamic> item;
  final int? maxEntries;

  @override
  Widget build(BuildContext context) {
    var entries = flatten(item).entries
        .where((e) => e.value != null && '${e.value}'.isNotEmpty)
        .toList();
    if (maxEntries != null) {
      entries = entries.take(maxEntries!).toList();
    }
    return Wrap(
      spacing: 10,
      runSpacing: 10,
      children: entries.map((e) {
        return Container(
          width: MediaQuery.sizeOf(context).width > 700 ? 210 : double.infinity,
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: const Color(0xFF111827),
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                labelize(e.key),
                style: const TextStyle(fontSize: 11, color: Colors.white54),
              ),
              const SizedBox(height: 3),
              Text('${e.value}', maxLines: 2, overflow: TextOverflow.ellipsis),
            ],
          ),
        );
      }).toList(),
    );
  }
}

class SummaryStrip extends StatelessWidget {
  const SummaryStrip({super.key, required this.items, required this.module});
  final List<Map<String, dynamic>> items;
  final ApiModule module;

  @override
  Widget build(BuildContext context) {
    final statuses = <String, int>{};
    for (final item in items) {
      final status = statusText(item);
      if (status != null) statuses[status] = (statuses[status] ?? 0) + 1;
    }
    return SizedBox(
      height: 74,
      child: ListView(
        scrollDirection: Axis.horizontal,
        children: [
          StatTile(
            label: 'Total ${module.shortTitle}',
            value: '${items.length}',
            color: Colors.redAccent,
          ),
          ...statuses.entries
              .take(5)
              .map(
                (e) => StatTile(
                  label: labelize(e.key),
                  value: '${e.value}',
                  color: Colors.blueAccent,
                ),
              ),
        ],
      ),
    );
  }
}

class StatTile extends StatelessWidget {
  const StatTile({
    super.key,
    required this.label,
    required this.value,
    required this.color,
  });
  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 160,
      margin: const EdgeInsets.only(right: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: panel,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            value,
            style: TextStyle(
              fontSize: 24,
              fontWeight: FontWeight.w900,
              color: color,
            ),
          ),
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: Colors.white60),
          ),
        ],
      ),
    );
  }
}
