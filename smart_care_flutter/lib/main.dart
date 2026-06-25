import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';

part 'auth/login_screen.dart';
part 'core/api_client.dart';
part 'core/helpers.dart';
part 'dashboard/dashboard_screen.dart';
part 'dashboard/employee_dashboard.dart';
part 'dashboard/firm_admin_dashboard.dart';
part 'dashboard/stock_challan_pages.dart';
part 'dashboard/engineer_dashboard.dart';
part 'dashboard/customer_dashboard.dart';
part 'dashboard/service_center_dashboard.dart';
part 'dashboard/master_admin_dashboard.dart';
part 'forms/product_request_dialog.dart';
part 'modules/data_card.dart';
part 'modules/module_catalog.dart';
part 'modules/module_models.dart';
part 'modules/module_page.dart';
part 'public/register_screen.dart';
part 'public/track_screen.dart';
part 'shared/widgets.dart';

void main() {
  runApp(const SmartCareApp());
}

const bg = Color(0xFF111827);
const panel = Color(0xFF1F2937);
const panelSoft = Color(0xFF263244);
const border = Color(0xFF374151);
const red = Color(0xFFDC2626);

class SmartCareApp extends StatefulWidget {
  const SmartCareApp({super.key});

  @override
  State<SmartCareApp> createState() => _SmartCareAppState();
}

class _SmartCareAppState extends State<SmartCareApp> {
  final ApiClient api = ApiClient();
  UserSession? session;
  bool loading = true;

  @override
  void initState() {
    super.initState();
    _restore();
  }

  Future<void> _restore() async {
    api.baseUrl = ApiClient.defaultBaseUrl();
    setState(() => loading = false);
  }

  Future<void> _saveSession(String token, Map<String, dynamic> user) async {
    api.token = token;
    setState(() => session = UserSession.fromJson(user));
  }

  Future<void> _logout() async {
    api.token = null;
    setState(() => session = null);
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'SmartCare',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        brightness: Brightness.dark,
        scaffoldBackgroundColor: bg,
        colorScheme: const ColorScheme.dark(
          primary: red,
          secondary: Color(0xFF2563EB),
          surface: panel,
        ),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: const Color(0xFF374151),
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(8),
            borderSide: const BorderSide(color: border),
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(8),
            borderSide: const BorderSide(color: border),
          ),
          focusedBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(8),
            borderSide: const BorderSide(color: red, width: 1.6),
          ),
        ),
        cardTheme: CardThemeData(
          color: panel,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(8),
            side: const BorderSide(color: border),
          ),
        ),
      ),
      home: loading
          ? const Center(child: CircularProgressIndicator())
          : session == null
          ? LoginScreen(api: api, onLoggedIn: _saveSession)
          : DashboardScreen(api: api, session: session!, onLogout: _logout),
    );
  }
}
