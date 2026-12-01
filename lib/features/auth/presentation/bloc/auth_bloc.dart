import 'dart:async';
import '../../../../core/services/lead_stages_service.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../../../../core/services/role_permission_service.dart';
import '../../domain/entities/app_user.dart';
import '../../domain/repositories/auth_repository.dart';
import 'auth_event.dart';
import 'auth_state.dart';

class AuthBloc extends Bloc<AuthEvent, AuthState> {
  final AuthRepository _authRepository;
  StreamSubscription? _authSubscription;
  /// a password sign-in is running: it checks the account itself, so the session event it causes is not checked twice
  bool _signingIn = false;

  AuthBloc({required AuthRepository authRepository})
      : _authRepository = authRepository,
        super(AuthInitial()) {
    on<AuthCheckRequested>(_onAuthCheckRequested);
    on<AuthUserChanged>(_onAuthUserChanged);
    on<AuthSignInRequested>(_onAuthSignInRequested);
    on<AuthSignOutRequested>(_onAuthSignOutRequested);
    on<AuthPasswordResetRequested>(_onAuthPasswordResetRequested);
    on<AuthOTPVerificationRequested>(_onAuthOTPVerificationRequested);
    on<AuthPasswordResetSubmitted>(_onAuthPasswordResetSubmitted);
    on<AuthChangePasswordRequested>(_onAuthChangePasswordRequested);

    _authSubscription = _authRepository.authStateChanges.listen((user) {
      add(AuthUserChanged(user));
    });
  }

  @override
  Future<void> close() {
    _authSubscription?.cancel();
    return super.close();
  }

  /// A session only counts as signed in once the account check passes (active member of an active company)
  /// and the role's rights are loaded, so the dashboard opens with the right modules.
  Future<void> _admit(AppUser user, Emitter<AuthState> emit) async {
    try {
      final company = await _authRepository.verifyAccess();
      if (company != null) RolePermissionService.instance.setCompanyName(company);
      await RolePermissionService.instance.syncPermissions();
      // the company's lead stages (names, colours, open / closed), as set on the web portal
      await LeadStagesService.instance.load();
      emit(Authenticated(user: user));
    } catch (e) {
      RolePermissionService.instance.clear();
      LeadStagesService.instance.clear();
      emit(AuthFailure(errorMessage: e.toString().replaceAll('Exception: ', '')));
    }
  }

  Future<void> _onAuthUserChanged(
    AuthUserChanged event,
    Emitter<AuthState> emit,
  ) async {
    final user = event.user;
    if (user == null) {
      RolePermissionService.instance.clear();
      LeadStagesService.instance.clear();
      emit(Unauthenticated());
      return;
    }
    // token refreshes for the same, already admitted user need no new check
    if (_signingIn) return;
    if (state is Authenticated && (state as Authenticated).user.id == user.id) return;
    await _admit(user, emit);
  }

  Future<void> _onAuthCheckRequested(
    AuthCheckRequested event,
    Emitter<AuthState> emit,
  ) async {
    try {
      final user = _authRepository.currentUser;
      if (user != null) {
        await _admit(user, emit);
      } else {
        emit(Unauthenticated());
      }
    } catch (_) {
      emit(Unauthenticated());
    }
  }

  Future<void> _onAuthSignInRequested(
    AuthSignInRequested event,
    Emitter<AuthState> emit,
  ) async {
    emit(AuthLoading());
    _signingIn = true;
    try {
      final user = await _authRepository.signInWithEmail(
        email: event.email,
        password: event.password,
      );
      await _admit(user, emit);
    } catch (e) {
      emit(AuthFailure(errorMessage: e.toString().replaceAll('Exception: ', '')));
    } finally {
      _signingIn = false;
    }
  }

  Future<void> _onAuthSignOutRequested(
    AuthSignOutRequested event,
    Emitter<AuthState> emit,
  ) async {
    emit(AuthLoading());
    try {
      await _authRepository.signOut();
      RolePermissionService.instance.clear();
      LeadStagesService.instance.clear();
      emit(Unauthenticated());
    } catch (e) {
      emit(AuthFailure(errorMessage: e.toString().replaceAll('Exception: ', '')));
    }
  }

  Future<void> _onAuthPasswordResetRequested(
    AuthPasswordResetRequested event,
    Emitter<AuthState> emit,
  ) async {
    emit(AuthLoading());
    try {
      await _authRepository.sendPasswordResetEmail(email: event.email);
      emit(AuthResetPasswordEmailSent());
    } catch (e) {
      emit(AuthFailure(errorMessage: e.toString().replaceAll('Exception: ', '')));
    }
  }

  Future<void> _onAuthOTPVerificationRequested(
    AuthOTPVerificationRequested event,
    Emitter<AuthState> emit,
  ) async {
    emit(AuthLoading());
    try {
      await _authRepository.verifyOTP(
        email: event.email,
        token: event.token,
      );
      emit(AuthOTPVerified());
    } catch (e) {
      emit(AuthFailure(errorMessage: e.toString().replaceAll('Exception: ', '')));
    }
  }

  Future<void> _onAuthPasswordResetSubmitted(
    AuthPasswordResetSubmitted event,
    Emitter<AuthState> emit,
  ) async {
    emit(AuthLoading());
    try {
      await _authRepository.resetPassword(newPassword: event.newPassword);
      emit(AuthPasswordResetSuccess());
    } catch (e) {
      emit(AuthFailure(errorMessage: e.toString().replaceAll('Exception: ', '')));
    }
  }

  Future<void> _onAuthChangePasswordRequested(
    AuthChangePasswordRequested event,
    Emitter<AuthState> emit,
  ) async {
    emit(AuthLoading());
    try {
      await _authRepository.changePassword(
        currentPassword: event.currentPassword,
        newPassword: event.newPassword,
      );
      emit(AuthChangePasswordSuccess());
    } catch (e) {
      emit(AuthFailure(errorMessage: e.toString().replaceAll('Exception: ', '')));
    }
  }
}

