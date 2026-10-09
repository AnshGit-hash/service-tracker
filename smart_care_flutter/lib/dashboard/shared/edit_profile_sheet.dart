import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';

/// Self-service profile edit — `PUT /api/profile/update`, available to
/// every role (see API_REFERENCE.md `profile`). Shared across all
/// dashboards instead of duplicated per role. For `firmAdmin`, the website
/// also shows a "Firm details" section (`GET /api/firms/{firmId}`, same PUT
/// with `firmName`/`firmAddress`/`firmPhone`/`firmWebsite` keys).
///
/// Security-sensitive fields follow the server's rules: a new password needs
/// the current password, and a new phone number needs a code sent to that
/// number (`POST /api/profile/phone-otp`). The ordinary details are saved in
/// a separate request first, so a wrong password or code never costs the user
/// their name / email / address edits.
Future<void> showEditProfileSheet(BuildContext context, AppSession session) async {
  final user = session.user!;
  final name = TextEditingController(text: user.name);
  final email = TextEditingController(text: user.email ?? '');
  final phone = TextEditingController(text: user.phone ?? '');
  final phoneOtp = TextEditingController();
  final address = TextEditingController();
  final currentPassword = TextEditingController();
  final password = TextEditingController();
  final firmName = TextEditingController();
  final firmAddress = TextEditingController();
  final firmPhone = TextEditingController();
  final firmWebsite = TextEditingController();
  final isFirmAdmin = user.role == 'firmAdmin';
  bool busy = false;
  bool sendingOtp = false;
  bool loadingFirm = isFirmAdmin;
  bool firmLoaded = false;
  String? error;
  String? otpNote;
  // What the server already has; updated as parts of the save succeed.
  var savedName = user.name;
  var savedEmail = user.email ?? '';
  var savedPhone = (user.phone ?? '').trim();

  await showScSheet(
    context,
    title: 'Edit profile',
    subtitle: 'Leave the password fields blank to keep your password',
    child: StatefulBuilder(builder: (context, setState) {
      void update(VoidCallback fn) {
        if (context.mounted) setState(fn);
      }

      // Loaded once (not on every rebuild, which would overwrite what is being typed).
      if (loadingFirm && !firmLoaded) {
        firmLoaded = true; // "attempted"
        session.api.request('GET', '/api/firms/${pathSeg(user.firmId)}').then((res) {
          final firm = res.data as Map;
          firmName.text = '${firm['name'] ?? ''}';
          firmAddress.text = '${firm['address'] ?? ''}';
          firmPhone.text = '${firm['phone'] ?? ''}';
          firmWebsite.text = '${firm['website'] ?? ''}';
          update(() => loadingFirm = false);
        }).catchError((e) {
          update(() {
            loadingFirm = false;
            firmLoaded = false;
            error = 'Could not load your firm details, so they are left unchanged. ${friendlyError(e)}';
          });
        });
      }
      final phoneChanged = normalizePhone(phone.text) != normalizePhone(savedPhone);

      Future<void> sendOtp() async {
        final target = phone.text.trim();
        if (target.isEmpty) {
          update(() => error = 'Enter the new phone number first.');
          return;
        }
        update(() {
          sendingOtp = true;
          error = null;
        });
        try {
          final res = await session.api.request('POST', '/api/profile/phone-otp', body: {'phone': target});
          final masked = res.data is Map ? (res.data as Map)['maskedPhone'] : null;
          update(() {
            otpNote = 'Code sent by WhatsApp to ${masked ?? 'the new number'}.';
            sendingOtp = false;
          });
        } catch (e) {
          update(() {
            error = friendlyError(e);
            sendingOtp = false;
          });
        }
      }

      Future<void> save() async {
        error = null;
        final newPass = password.text;
        final newPhone = phone.text.trim();
        if (newPass.isNotEmpty && currentPassword.text.isEmpty) {
          update(() => error = 'Enter your current password to set a new one.');
          return;
        }
        if (newPass.isNotEmpty && newPass.length < 6) {
          update(() => error = 'The new password must be at least 6 characters.');
          return;
        }
        if (normalizePhone(newPhone) != normalizePhone(savedPhone) && phoneOtp.text.trim().isEmpty) {
          update(() => error = 'Tap "Send OTP" and enter the code sent to the new number.');
          return;
        }
        update(() => busy = true);

        // Step 1: ordinary details (only what changed).
        final details = <String, dynamic>{
          if (name.text.trim() != savedName && name.text.trim().isNotEmpty) 'name': name.text.trim(),
          if (email.text.trim() != savedEmail) 'email': email.text.trim(),
          // The server never sends the stored address back, so the field starts blank:
          // only send it when the user typed something.
          if (address.text.trim().isNotEmpty) 'address': address.text.trim(),
          if (isFirmAdmin && !loadingFirm && firmLoaded) ...{
            'firmName': firmName.text.trim(),
            'firmAddress': firmAddress.text.trim(),
            'firmPhone': firmPhone.text.trim(),
            'firmWebsite': firmWebsite.text.trim(),
          },
        };
        final security = <String, dynamic>{
          if (normalizePhone(newPhone) != normalizePhone(savedPhone)) ...{'phone': newPhone, 'phoneOtp': phoneOtp.text.trim()},
          if (newPass.isNotEmpty) ...{'password': newPass, 'currentPassword': currentPassword.text},
        };
        var detailsSaved = false;
        try {
          if (details.isNotEmpty) {
            await session.api.request('PUT', '/api/profile/update', body: details);
            detailsSaved = true;
            savedName = details['name'] as String? ?? savedName;
            savedEmail = details['email'] as String? ?? savedEmail;
            address.clear();
            await session.refreshUser(session.user!.copyWith(
              name: savedName,
              email: savedEmail,
              firmName: isFirmAdmin && details.containsKey('firmName') ? firmName.text.trim() : null,
            ));
          }
          if (security.isNotEmpty) {
            await session.api.request('PUT', '/api/profile/update', body: security);
            if (security.containsKey('phone')) {
              savedPhone = newPhone;
              await session.refreshUser(session.user!.copyWith(phone: newPhone));
            }
          }
          if (context.mounted) Navigator.of(context).pop();
          session.showToast('Profile updated.');
        } catch (e) {
          update(() {
            busy = false;
            error = detailsSaved ? 'Your details were saved, but the password / phone change was not: ${friendlyError(e)}' : friendlyError(e);
          });
        }
      }

      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ScField(label: 'Name', controller: name),
          const SizedBox(height: 12),
          ScField(label: 'Email', controller: email),
          const SizedBox(height: 12),
          ScField(label: 'Phone', controller: phone, onChanged: (_) => update(() {})),
          if (phoneChanged) ...[
            const SizedBox(height: 8),
            Row(children: [
              Expanded(child: ScField(label: 'Code sent to the new number', controller: phoneOtp, hint: '6-digit code')),
              const SizedBox(width: 10),
              ScButton(
                label: sendingOtp ? 'Sending…' : (otpNote == null ? 'Send OTP' : 'Resend'),
                kind: ScButtonKind.secondary,
                dense: true,
                onTap: sendingOtp ? null : sendOtp,
              ),
            ]),
            if (otpNote != null)
              Padding(padding: const EdgeInsets.only(top: 6), child: Text(otpNote!, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6)))),
          ],
          const SizedBox(height: 12),
          ScField(label: 'Address', controller: address),
          const SizedBox(height: 12),
          ScField(label: 'Current password (only to change it)', controller: currentPassword, obscure: true),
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
          if (error != null) ...[
            const SizedBox(height: 12),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Icon(PhosphorIconsRegular.warningCircle, size: 14, color: AppColors.dangerText),
              const SizedBox(width: 6),
              Expanded(child: Text(error!, style: const TextStyle(fontSize: 12, color: AppColors.dangerText))),
            ]),
          ],
          const SizedBox(height: 16),
          ScButton(label: busy ? 'Saving…' : 'Save changes', expand: true, onTap: busy ? null : save),
        ],
      );
    }),
  );
}
