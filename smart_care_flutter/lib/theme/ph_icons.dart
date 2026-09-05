import 'package:flutter/material.dart';

/// Drop-in stand-in for the `phosphor_flutter` package's `PhosphorIconsRegular`
/// class, backed by Material icons instead. `phosphor_flutter` pins its icon
/// data class to a pre-Flutter-3.44 `IconData` API (`IconData` is now a
/// `final` class and can no longer be extended), so it can't build against
/// the SDK this app targets. Every call site elsewhere in the app still
/// reads `PhosphorIconsRegular.foo` / `PhosphorIconsFill.foo` — only the
/// import needs to point here instead of the real package.
class PhosphorIconsRegular {
  const PhosphorIconsRegular._();

  static const addressBook = Icons.contacts_outlined;
  static const arrowDownLeft = Icons.south_west;
  static const arrowLeft = Icons.arrow_back;
  static const arrowUpRight = Icons.north_east;
  static const arrowsClockwise = Icons.sync;
  static const arrowsLeftRight = Icons.swap_horiz;
  static const bell = Icons.notifications_outlined;
  static const bellRinging = Icons.notifications_active_outlined;
  static const briefcase = Icons.work_outline;
  static const buildings = Icons.apartment_outlined;
  static const calendarCheck = Icons.event_available_outlined;
  static const camera = Icons.camera_alt_outlined;
  static const caretRight = Icons.chevron_right;
  static const chartBar = Icons.bar_chart_outlined;
  static const chatCircleDots = Icons.chat_bubble_outline;
  static const check = Icons.check;
  static const checkCircle = Icons.check_circle_outline;
  static const checks = Icons.done_all;
  static const circle = Icons.circle_outlined;
  static const clipboardText = Icons.assignment_outlined;
  static const clock = Icons.access_time;
  static const clockCountdown = Icons.hourglass_bottom_outlined;
  static const clockCounterClockwise = Icons.history;
  static const cloudArrowUp = Icons.cloud_upload_outlined;
  static const cloudCheck = Icons.cloud_done_outlined;
  static const cloudSlash = Icons.cloud_off_outlined;
  static const crownSimple = Icons.workspace_premium_outlined;
  static const dotsThreeCircle = Icons.more_horiz;
  static const downloadSimple = Icons.download_outlined;
  static const engine = Icons.settings_outlined;
  static const filePdf = Icons.picture_as_pdf_outlined;
  static const fileText = Icons.description_outlined;
  static const fileXls = Icons.grid_on_outlined;
  static const fingerprint = Icons.fingerprint;
  static const fire = Icons.local_fire_department_outlined;
  static const handshake = Icons.handshake_outlined;
  static const house = Icons.home_outlined;
  static const houseLine = Icons.home_repair_service_outlined;
  static const imageSquare = Icons.image_outlined;
  static const link = Icons.link;
  static const lockKey = Icons.lock_outline;
  static const magnifyingGlass = Icons.search;
  static const mapPin = Icons.location_on_outlined;
  static const mapTrifold = Icons.map_outlined;
  static const megaphone = Icons.campaign_outlined;
  static const navigationArrow = Icons.navigation_outlined;
  static const notePencil = Icons.edit_note_outlined;
  static const package = Icons.inventory_2_outlined;
  static const paperPlaneTilt = Icons.send_outlined;
  static const password = Icons.password_outlined;
  static const phoneCall = Icons.call_outlined;
  static const phoneOutgoing = Icons.call_made_outlined;
  static const plus = Icons.add;
  static const plusCircle = Icons.add_circle_outline;
  static const qrCode = Icons.qr_code_outlined;
  static const question = Icons.help_outline;
  static const receipt = Icons.receipt_long_outlined;
  static const scan = Icons.qr_code_scanner_outlined;
  static const sealCheck = Icons.verified_outlined;
  static const shareNetwork = Icons.share_outlined;
  static const signOut = Icons.logout_outlined;
  static const signature = Icons.draw_outlined;
  static const square = Icons.check_box_outline_blank;
  static const squaresFour = Icons.grid_view_outlined;
  static const storefront = Icons.storefront_outlined;
  static const swap = Icons.swap_horiz;
  static const tag = Icons.sell_outlined;
  static const sliders = Icons.tune;
  static const toggleLeft = Icons.toggle_off_outlined;
  static const toggleRight = Icons.toggle_on_outlined;
  static const trash = Icons.delete_outline;
  static const tray = Icons.inbox_outlined;
  static const trayArrowDown = Icons.move_to_inbox_outlined;
  static const trendUp = Icons.trending_up;
  static const truck = Icons.local_shipping_outlined;
  static const user = Icons.person_outline;
  static const userCircle = Icons.account_circle_outlined;
  static const userGear = Icons.manage_accounts_outlined;
  static const userPlus = Icons.person_add_alt_outlined;
  static const userSwitch = Icons.switch_account_outlined;
  static const usersThree = Icons.groups_outlined;
  static const wallet = Icons.account_balance_wallet_outlined;
  static const warning = Icons.warning_amber_outlined;
  static const warningCircle = Icons.error_outline;
  static const warningOctagon = Icons.report_problem_outlined;
  static const wrench = Icons.build_outlined;
  static const x = Icons.close;
  static const xCircle = Icons.cancel_outlined;
}

/// Filled-weight stand-in — used for active tab/state icons.
class PhosphorIconsFill {
  const PhosphorIconsFill._();

  static const bell = Icons.notifications;
  static const buildings = Icons.apartment;
  static const chartBar = Icons.bar_chart;
  static const checkSquare = Icons.check_box;
  static const clipboardText = Icons.assignment;
  static const dotsThreeCircle = Icons.more_horiz;
  static const handshake = Icons.handshake;
  static const house = Icons.home;
  static const mapTrifold = Icons.map;
  static const package = Icons.inventory_2;
  static const qrCode = Icons.qr_code;
  static const radioButton = Icons.radio_button_checked;
  static const receipt = Icons.receipt_long;
  static const scan = Icons.qr_code_scanner;
  static const shieldCheck = Icons.verified_user;
  static const squaresFour = Icons.grid_view;
  static const tray = Icons.inbox;
  static const truck = Icons.local_shipping;
  static const userCircle = Icons.account_circle;
  static const usersThree = Icons.groups;
  static const wallet = Icons.account_balance_wallet;
  static const wrench = Icons.build;
}
