import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';

/// Self-service profile edit — `PUT /api/profile/update`, available to
/// every role (see API_REFERENCE.md `profile`). Shared across all
/// dashboards instead of duplicated per role. For `firmAdmin`, the website
/// also shows a "Firm details" section (`GET /api/firms/{firmId}`, same PUT
/// with `firmName`/`firmAddress`/`firmPhone`/`firmWebsite` keys) — loaded
/// lazily here since only that role can see or change it.
Future<void> showEditProfileSheet(BuildContext context, AppSession session) async {
  final user = session.user!;
  final name = TextEditingController(text: user.name);
  final email = TextEditingController(text: user.email ?? '');
  final phone = TextEditingController(text: user.phone ?? '');
  final address = TextEditingController();
  final password = TextEditingController();
  final firmName = TextEditingController();
  final firmAddress = TextEditingController();
  final firmPhone = TextEditingController();
  final firmWebsite = TextEditingController();
  final isFirmAdmin = user.role == 'firmAdmin';
  bool busy = false;
  bool loadingFirm = isFirmAdmin;

  await showScSheet(
    context,
    title: 'Edit profile',
    subtitle: 'Leave password blank to keep it unchanged',
    child: StatefulBuilder(builder: (context, setState) {
      if (loadingFirm) {
        session.api.request('GET', '/api/firms/${user.firmId}').then((res) {
          final firm = res.data as Map;
          firmName.text = '${firm['name'] ?? ''}';
          firmAddress.text = '${firm['address'] ?? ''}';
          firmPhone.text = '${firm['phone'] ?? ''}';
          firmWebsite.text = '${firm['website'] ?? ''}';
          setState(() => loadingFirm = false);
        }).catchError((_) {
          setState(() => loadingFirm = false);
        });
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ScField(label: 'Name', controller: name),
          const SizedBox(height: 12),
          ScField(label: 'Email', controller: email),
          const SizedBox(height: 12),
          ScField(label: 'Phone', controller: phone),
          const SizedBox(height: 12),
          ScField(label: 'Address', controller: address),
          const SizedBox(height: 12),
          ScField(label: 'New password (optional)', controller: password, obscure: true, hint: 'At least 6 characters'),
          if (isFirmAdmin) ...[
            const SizedBox(height: 20),
            const SectionLabel('Firm details', padding: EdgeInsets.only(bottom: 8)),
            if (loadingFirm)
              const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: LinearProgressIndicator())
            else ...[
              ScField(label: 'Firm name', controller: firmName),
              const SizedBox(height: 12),
              ScField(label: 'Firm address', controller: firmAddress),
              const SizedBox(height: 12),
              ScField(label: 'Firm phone', controller: firmPhone),
              const SizedBox(height: 12),
              ScField(label: 'Firm website', controller: firmWebsite),
            ],
          ],
          const SizedBox(height: 16),
          ScButton(
            label: busy ? 'Saving…' : 'Save changes',
            expand: true,
            onTap: busy
                ? null
                : () async {
                    setState(() => busy = true);
                    try {
                      await session.api.request('PUT', '/api/profile/update', body: {
                        'name': name.text.trim(),
                        'email': email.text.trim(),
                        'phone': phone.text.trim(),
                        // The server never sends the stored address back on login, so this
                        // field always starts blank — only include it when the user actually
                        // typed something this session, or an untouched save (e.g. just a
                        // password change) would silently blank out their real address.
                        if (address.text.trim().isNotEmpty) 'address': address.text.trim(),
                        if (password.text.isNotEmpty) 'password': password.text,
                        if (isFirmAdmin) ...{
                          'firmName': firmName.text.trim(),
                          'firmAddress': firmAddress.text.trim(),
                          'firmPhone': firmPhone.text.trim(),
                          'firmWebsite': firmWebsite.text.trim(),
                        },
                      });
                      await session.refreshUser(UserSession(
                        id: user.id,
                        name: name.text.trim(),
                        role: user.role,
                        email: email.text.trim(),
                        phone: phone.text.trim(),
                        firmId: user.firmId,
                        firmName: isFirmAdmin ? firmName.text.trim() : user.firmName,
                        masterOverride: user.masterOverride,
                        impersonatedByName: user.impersonatedByName,
                        isGracePeriod: user.isGracePeriod,
                        gracePeriodEndDate: user.gracePeriodEndDate,
                        permissions: user.permissions,
                      ));
                      if (context.mounted) Navigator.of(context).pop();
                      session.showToast('Profile updated.');
                    } catch (e) {
                      session.showToast(e.toString(), error: true);
                      setState(() => busy = false);
                    }
                  },
          ),
        ],
      );
    }),
  );
}
