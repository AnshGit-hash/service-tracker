import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../models/models.dart';
import '../../sheets/form_sheets.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';
import '../job/job_detail_screen.dart';
import '../route/route_screen.dart';
import 'list_shell.dart';

Widget jobRow(BuildContext context, Job j) {
  return ScListRow(
    title: j.name,
    sub: j.ticket,
    tag: ScTag.job(j.status),
    icon: j.priority == JobPriority.high ? PhosphorIconsRegular.fire : PhosphorIconsRegular.clock,
    meta: '${j.slot} · ${j.km} km',
    flag: j.engineer,
    onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => JobDetailScreen(jobId: j.id))),
  );
}

const _kJobFilters = ['All', 'Today', 'High priority', 'Closed'];

/// Engineer "Jobs" tab.
class JobsListScreen extends StatefulWidget {
  const JobsListScreen({super.key});
  @override
  State<JobsListScreen> createState() => _JobsListScreenState();
}

class _JobsListScreenState extends State<JobsListScreen> {
  String _filter = 'All';

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.jobs.where((j) => j.engineer == state.me.name).toList();
    list = list.where((j) {
      return switch (_filter) {
        'Today' => j.slot.startsWith('Today'),
        'High priority' => j.priority == JobPriority.high,
        'Closed' => j.status == JobStatus.closed,
        _ => true,
      };
    }).toList();
    final openCount = state.jobs.where((j) => j.engineer == state.me.name && j.status != JobStatus.closed).length;
    return ListShell(
      title: 'My jobs',
      subtitle: '$openCount open · Zone 3',
      showBack: false,
      headerActions: [
        ScIconButton(icon: PhosphorIconsRegular.mapTrifold, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RouteScreen()))),
      ],
      filters: FilterChips(options: _kJobFilters, value: _filter, onChanged: (f) => setState(() => _filter = f)),
      rows: list.map((j) => jobRow(context, j)).toList(),
      emptyLabel: 'No jobs match this filter.',
      emptyIcon: PhosphorIconsRegular.tray,
    );
  }
}

const _kOnsiteFilters = ['All', 'Unassigned', 'Escalated'];

/// Employee / firmAdmin "On-site service" list.
class OnsiteListScreen extends StatefulWidget {
  const OnsiteListScreen({super.key});
  @override
  State<OnsiteListScreen> createState() => _OnsiteListScreenState();
}

class _OnsiteListScreenState extends State<OnsiteListScreen> {
  final _query = TextEditingController();
  String _filter = 'All';

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.jobs.where((j) {
      return switch (_filter) {
        'Unassigned' => j.status == JobStatus.unassigned,
        'Escalated' => j.status == JobStatus.escalated,
        _ => true,
      };
    }).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) {
      list = list.where((j) => j.ticket.toLowerCase().contains(q) || j.name.toLowerCase().contains(q) || j.addr.toLowerCase().contains(q)).toList();
    }
    return ListShell(
      title: 'On-site service',
      subtitle: '${state.jobs.length} tickets',
      search: ScSearchBar(controller: _query, hint: 'Ticket, customer, area', onChanged: (_) => setState(() {})),
      filters: FilterChips(options: _kOnsiteFilters, value: _filter, onChanged: (f) => setState(() => _filter = f)),
      rows: list.map((j) => jobRow(context, j)).toList(),
      emptyLabel: 'No tickets match this filter.',
      emptyIcon: PhosphorIconsRegular.tray,
      fab: ScFab(
        icon: PhosphorIconsRegular.plus,
        onTap: () => showNewJobSheet(context, onCreate: (name, phone, addr, problem) => context.read<AppState>().createJob(name: name, phone: phone, addr: addr, problem: problem)),
      ),
    );
  }
}
