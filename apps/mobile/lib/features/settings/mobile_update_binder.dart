import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers/app_providers.dart';
import '../../core/update/mobile_update_provider.dart';
import 'mobile_update_sheet.dart';

/// Runs one silent Android update check after launch, opens the bottom update
/// sheet when eligible, and resumes installation once install permission is
/// granted in system settings.
class MobileUpdateBinder extends ConsumerStatefulWidget {
  const MobileUpdateBinder({
    super.key,
    required this.navigatorKey,
    required this.child,
  });

  final GlobalKey<NavigatorState> navigatorKey;
  final Widget child;

  @override
  ConsumerState<MobileUpdateBinder> createState() => _MobileUpdateBinderState();
}

class _MobileUpdateBinderState extends ConsumerState<MobileUpdateBinder> {
  Timer? _startupTimer;

  @override
  void initState() {
    super.initState();
    _startupTimer = Timer(const Duration(milliseconds: 1500), () {
      if (!mounted) return;
      unawaited(ref.read(mobileUpdateProvider.notifier).runStartupSilentCheck());
    });
  }

  @override
  void dispose() {
    _startupTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<String?>(
      mobileUpdateProvider.select((state) => state.autoPromptVersionKey),
      (previous, next) {
        if (next == null || next.isEmpty || next == previous) return;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted) return;
          // Use the Navigator's Overlay context (a descendant of Navigator) so
          // showModalBottomSheet -> Navigator.of(context, rootNavigator: true)
          // resolves the root Navigator instead of failing on Navigator's own
          // BuildContext.
          final navContext =
              widget.navigatorKey.currentState?.overlay?.context;
          if (navContext == null || !navContext.mounted) return;
          ref.read(mobileUpdateProvider.notifier).markAutoPromptShown();
          unawaited(showMobileUpdateSheet(navContext));
        });
      },
    );

    ref.listen<bool>(appForegroundProvider, (previous, next) {
      if (previous == false && next == true) {
        unawaited(ref.read(mobileUpdateProvider.notifier).handleAppResumed());
      }
    });

    return widget.child;
  }
}
