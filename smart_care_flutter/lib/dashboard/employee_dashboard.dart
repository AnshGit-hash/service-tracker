part of '../main.dart';

class EmployeeDashboardScreen extends StatelessWidget {
  const EmployeeDashboardScreen({
    super.key,
    required this.api,
    required this.session,
    required this.onLogout,
  });

  final ApiClient api;
  final UserSession session;
  final Future<void> Function() onLogout;

  @override
  Widget build(BuildContext context) {
    return FirmAdminDashboardScreen(
      api: api,
      session: session,
      onLogout: onLogout,
      employeeMode: true,
    );
  }
}
