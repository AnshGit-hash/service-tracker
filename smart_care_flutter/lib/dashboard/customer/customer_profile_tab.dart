import 'package:flutter/material.dart';

import '../shared/profile_screen.dart';

class CustomerProfileTab extends StatelessWidget {
  const CustomerProfileTab({super.key, this.showBack = false});
  final bool showBack;

  @override
  Widget build(BuildContext context) => ProfileScreen(showBack: showBack);
}
