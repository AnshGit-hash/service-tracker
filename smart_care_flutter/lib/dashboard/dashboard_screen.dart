part of '../main.dart';

class DashboardScreen extends StatefulWidget {
  const DashboardScreen({
    super.key,
    required this.api,
    required this.session,
    required this.onLogout,
  });
  final ApiClient api;
  final UserSession session;
  final Future<void> Function() onLogout;

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  int index = 0;

  @override
  Widget build(BuildContext context) {
    if (widget.session.role == 'masterAdmin') {
      return MasterAdminDashboardScreen(
        api: widget.api,
        session: widget.session,
        onLogout: widget.onLogout,
      );
    }
    if (widget.session.role == 'firmAdmin') {
      return FirmAdminDashboardScreen(
        api: widget.api,
        session: widget.session,
        onLogout: widget.onLogout,
      );
    }
    if (widget.session.role == 'employee') {
      return EmployeeDashboardScreen(
        api: widget.api,
        session: widget.session,
        onLogout: widget.onLogout,
      );
    }
    if (widget.session.role == 'engineer') {
      return EngineerDashboardScreen(
        api: widget.api,
        session: widget.session,
        onLogout: widget.onLogout,
      );
    }
    if (widget.session.role == 'customer') {
      return CustomerDashboardScreen(
        api: widget.api,
        session: widget.session,
        onLogout: widget.onLogout,
      );
    }
    if (widget.session.role == 'service-center') {
      return ServiceCenterDashboardScreen(
        api: widget.api,
        session: widget.session,
        onLogout: widget.onLogout,
      );
    }

    final modules = modulesFor(widget.session);
    final selected = modules[index.clamp(0, modules.length - 1)];
    final wide = MediaQuery.sizeOf(context).width >= 900;

    return Scaffold(
      appBar: AppBar(
        backgroundColor: bg,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'SmartCare',
              style: TextStyle(fontWeight: FontWeight.w900),
            ),
            Text(
              '${widget.session.name} • ${roleLabel(widget.session.role)}',
              style: const TextStyle(fontSize: 12, color: Colors.white60),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Track RMA',
            onPressed: () => push(context, TrackScreen(api: widget.api)),
            icon: const Icon(Icons.manage_search),
          ),
          IconButton(
            tooltip: 'Profile',
            onPressed: () => _profileDialog(context),
            icon: const Icon(Icons.settings),
          ),
          IconButton(
            tooltip: 'Logout',
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      body: Row(
        children: [
          if (wide)
            NavigationRail(
              backgroundColor: const Color(0xFF0B1220),
              selectedIndex: index,
              onDestinationSelected: (v) => setState(() => index = v),
              labelType: NavigationRailLabelType.all,
              destinations: modules
                  .map(
                    (m) => NavigationRailDestination(
                      icon: Icon(m.icon),
                      label: Text(m.title),
                    ),
                  )
                  .toList(),
            ),
          Expanded(
            child: ModulePage(
              key: ValueKey(selected.title),
              api: widget.api,
              module: selected,
              session: widget.session,
            ),
          ),
        ],
      ),
      bottomNavigationBar: wide
          ? null
          : NavigationBar(
              selectedIndex: index,
              onDestinationSelected: (v) => setState(() => index = v),
              destinations: modules
                  .take(5)
                  .map(
                    (m) => NavigationDestination(
                      icon: Icon(m.icon),
                      label: m.shortTitle,
                    ),
                  )
                  .toList(),
            ),
      floatingActionButton: wide || modules.length <= 5
          ? null
          : FloatingActionButton.small(
              onPressed: () => _modulePicker(context, modules),
              backgroundColor: red,
              child: const Icon(Icons.apps),
            ),
    );
  }

  Future<void> _modulePicker(
    BuildContext context,
    List<ApiModule> modules,
  ) async {
    final picked = await showModalBottomSheet<int>(
      context: context,
      backgroundColor: panel,
      builder: (context) => SafeArea(
        child: ListView.builder(
          itemCount: modules.length,
          itemBuilder: (context, i) => ListTile(
            leading: Icon(modules[i].icon),
            title: Text(modules[i].title),
            onTap: () => Navigator.pop(context, i),
          ),
        ),
      ),
    );
    if (picked != null) setState(() => index = picked);
  }

  Future<void> _profileDialog(BuildContext context) async {
    final name = TextEditingController(text: widget.session.name);
    final email = TextEditingController(text: widget.session.email ?? '');
    final phone = TextEditingController(text: widget.session.phone ?? '');
    final firmName = TextEditingController(text: widget.session.firmName ?? '');
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Profile Settings'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: name,
                decoration: const InputDecoration(labelText: 'Name'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: email,
                decoration: const InputDecoration(labelText: 'Email'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: phone,
                decoration: const InputDecoration(labelText: 'Phone'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: firmName,
                decoration: const InputDecoration(labelText: 'Firm Name'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () async {
              try {
                await widget.api.request(
                  'PUT',
                  '/api/profile/update',
                  body: {
                    'name': name.text,
                    'email': email.text,
                    'phone': phone.text,
                    'firmName': firmName.text,
                  },
                );
                if (context.mounted) {
                  Navigator.pop(context);
                  showSnack(context, 'Profile updated.');
                }
              } catch (e) {
                if (context.mounted) {
                  showSnack(context, e.toString(), error: true);
                }
              }
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
  }
}
