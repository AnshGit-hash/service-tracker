import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../job/job_detail_screen.dart';

class RouteScreen extends StatelessWidget {
  const RouteScreen({super.key, this.showBack = true});
  final bool showBack;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final stops = state.jobs.where((j) => j.engineer == state.me.name && j.status != JobStatus.closed).toList();
    final totalKm = stops.fold<double>(0, (a, b) => a + b.km);

    return Scaffold(
      appBar: AppHeader(title: "Today's route", subtitle: '${stops.length} stops · ${totalKm.toStringAsFixed(1)} km · starts 11:00', showBack: showBack),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          Container(
            height: 150,
            decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
            child: Stack(
              children: [
                Positioned.fill(child: CustomPaint(painter: _RoutePainter(count: stops.length))),
                Positioned(
                  left: 12,
                  bottom: 10,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                    decoration: BoxDecoration(color: AppColors.bg, borderRadius: BorderRadius.circular(20), border: Border.all(color: AppColors.neutral800)),
                    child: const Text('Nagpur · zone 3', style: TextStyle(fontSize: 10.5)),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          ScButton(
            label: 'Start navigation',
            icon: PhosphorIconsRegular.navigationArrow,
            expand: true,
            onTap: stops.isEmpty ? null : () => state.showToast('Navigation started · ${stops.first.km} km to ${stops.first.name}'),
          ),
          const SizedBox(height: 22),
          const SectionLabel('Stops in order'),
          ...List.generate(stops.length, (i) {
            final j = stops[i];
            return Padding(
              padding: const EdgeInsets.only(bottom: 9),
              child: Material(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(AppRadius.md),
                child: InkWell(
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => JobDetailScreen(jobId: j.id))),
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                    child: Row(
                      children: [
                        Container(
                          width: 24,
                          height: 24,
                          decoration: const BoxDecoration(shape: BoxShape.circle, color: AppColors.accent),
                          alignment: Alignment.center,
                          child: Text('${i + 1}', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Colors.white)),
                        ),
                        const SizedBox(width: 11),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(children: [
                                Expanded(child: Text(j.name, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500))),
                                ScTag.job(j.status),
                              ]),
                              const SizedBox(height: 4),
                              Text(j.addr, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                              const SizedBox(height: 3),
                              Text('${j.slot} · ${j.km} km', style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            );
          }),
          if (stops.isEmpty) const EmptyState(icon: PhosphorIconsRegular.mapTrifold, text: 'No stops scheduled today.'),
        ],
      ),
    );
  }
}

class _RoutePainter extends CustomPainter {
  _RoutePainter({required this.count});
  final int count;

  @override
  void paint(Canvas canvas, Size size) {
    final grid = Paint()
      ..color = AppColors.neutral900
      ..strokeWidth = 1;
    for (double x = 0; x < size.width; x += 24) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), grid);
    }
    for (double y = 0; y < size.height; y += 24) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), grid);
    }
    if (count == 0) return;
    final positions = List.generate(count.clamp(0, 5), (i) => Offset(size.width * (0.15 + 0.16 * i), size.height * (0.3 + 0.1 * (i.isEven ? 1 : -1))));
    final path = Path()..moveTo(positions.first.dx, positions.first.dy);
    for (final p in positions.skip(1)) {
      path.lineTo(p.dx, p.dy);
    }
    final dashPaint = Paint()
      ..color = AppColors.accent.withValues(alpha: 0.5)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5;
    canvas.drawPath(path, dashPaint);
    for (var i = 0; i < positions.length; i++) {
      canvas.drawCircle(positions[i], 6, Paint()..color = AppColors.accent);
    }
  }

  @override
  bool shouldRepaint(covariant _RoutePainter oldDelegate) => oldDelegate.count != count;
}
