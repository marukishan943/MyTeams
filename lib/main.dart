import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:supabase_flutter/supabase_flutter.dart' hide AuthState;
import 'core/config/supabase_config.dart';
import 'core/di/injection_container.dart';
import 'core/router/app_router.dart';
import 'core/services/notification_service.dart';
import 'core/services/supabase_keep_alive_service.dart';
import 'features/auth/presentation/bloc/auth_bloc.dart';
import 'features/auth/presentation/bloc/auth_state.dart';
import 'features/geo/tracking_service.dart';
import 'theme/app_theme.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // GPS tracking service (only runs between Punch In and Punch Out, company switch geo_tracking)
  FlutterForegroundTask.initCommunicationPort();
  initForegroundTask();

  await Supabase.initialize(
    url: SupabaseConfig.url,
    publishableKey: SupabaseConfig.anonKey,
  );

  // Ping Supabase to refresh activity status
  SupabaseKeepAliveService.ping();

  await initDI();

  // reminders for tasks / follow-ups (planned on the phone)
  await NotificationService.instance.init();
  NotificationService.instance.onOpen = (route) {
    if (Supabase.instance.client.auth.currentUser != null) appRouter.push(route);
  };
  // back to the app: plan the reminders again from the latest tasks
  _lifecycle = AppLifecycleListener(onResume: NotificationService.instance.syncSoon);

  runApp(const MyTeamsApp());
}

// ignore: unused_element
AppLifecycleListener? _lifecycle;

class MyTeamsApp extends StatelessWidget {
  const MyTeamsApp({super.key});

  @override
  Widget build(BuildContext context) {
    return BlocProvider<AuthBloc>(
      create: (context) => sl<AuthBloc>(),
      child: BlocListener<AuthBloc, AuthState>(
        listenWhen: (prev, next) => next is Unauthenticated,
        listener: (context, state) {
          // signed out: no reminders of this user may ring on the phone any more
          NotificationService.instance.clear();
          const open = ['/', '/login', '/forgot-password', '/otp', '/reset-password', '/success'];
          final path = appRouter.routerDelegate.currentConfiguration.uri.path;
          if (!open.contains(path)) appRouter.go('/login');
        },
        child: MaterialApp.router(
          title: 'MY TEAMS',
          debugShowCheckedModeBanner: false,
          theme: AppTheme.lightTheme,
          routerConfig: appRouter,
        ),
      ),
    );
  }
}

