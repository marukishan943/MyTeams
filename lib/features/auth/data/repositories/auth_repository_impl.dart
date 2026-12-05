import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as supabase;
import '../../domain/entities/app_user.dart';
import '../../domain/repositories/auth_repository.dart';

/// Concrete implementation of [AuthRepository] using the Supabase Auth Client.
class AuthRepositoryImpl implements AuthRepository {
  final supabase.SupabaseClient _supabaseClient;

  AuthRepositoryImpl(this._supabaseClient);


  @override
  Future<AppUser> signInWithEmail({
    required String email,
    required String password,
  }) async {
    final cleanEmail = email.trim().toLowerCase();
    final cleanPassword = password.trim();

    try {
      final response = await _supabaseClient.auth.signInWithPassword(
        email: cleanEmail,
        password: cleanPassword,
      );
      final user = response.user;
      if (user == null) {
        throw const FormatException('Signin was successful, but no user data was returned.');
      }
      return AppUser(
        id: user.id, 
        email: user.email ?? cleanEmail,
        authProvider: user.appMetadata['provider'] as String?,
      );
    } on supabase.AuthException catch (e) {
      // Logins are created/updated by an Admin from the web portal (Settings > Users),
      // which stores them as hashed Supabase Auth passwords. No plaintext fallback.
      throw Exception(e.message);
    } catch (e) {
      throw Exception('An unexpected error occurred during signin: $e');
    }
  }

  /// Same messages as the web portal's login.
  static const Map<String, String> _blockedMessages = {
    'not_member': 'This account is not an active team member. Ask your administrator to add you in Settings > Users.',
    'inactive': 'Your account has been deactivated. Contact your company admin.',
    'suspended': "Your company's account is not active. Contact your company admin.",
    'expired': "Your company's subscription has expired. Contact your company admin to renew.",
  };

  @override
  Future<String?> verifyAccess() async {
    // a saved sign-in that has expired must be renewed first; if the server refuses it (signed out elsewhere,
    // password changed, removed), the person has to sign in again instead of seeing empty screens
    final session = _supabaseClient.auth.currentSession;
    if (session == null) throw Exception(_sessionExpired);
    if (session.isExpired) {
      try {
        await _supabaseClient.auth.refreshSession();
      } on supabase.AuthException catch (e) {
        debugPrint('session refresh refused: ${e.message}');
        await _dropSession();
        throw Exception(_sessionExpired);
      } catch (e) {
        // offline: keep the saved sign-in; the check below decides
        debugPrint('session refresh failed: $e');
      }
    }
    dynamic data;
    try {
      data = await _supabaseClient.rpc('my_account');
    } on supabase.PostgrestException catch (e) {
      // the server does not accept the sign-in (not signed in / token rejected)
      final rejected = e.code == '42501' || e.code == 'PGRST301' || e.code == 'PGRST302' ||
          (e.message.toLowerCase().contains('jwt'));
      if (rejected) {
        await _dropSession();
        throw Exception(_sessionExpired);
      }
      debugPrint('my_account check failed: $e');
      return null;
    } catch (e) {
      // could not ask (offline / server busy): don't lock the user out; the database still protects the data
      debugPrint('my_account check failed: $e');
      return null;
    }
    final account = data is Map ? Map<String, dynamic>.from(data) : <String, dynamic>{};
    final reason = account['blocked_reason']?.toString();
    final company = account['company'] is Map ? Map<String, dynamic>.from(account['company'] as Map) : null;
    if ((reason != null && reason.isNotEmpty) || company == null) {
      final message = account['is_platform_admin'] == true && (reason == null || reason == 'not_member')
          ? 'This is the platform owner account. Please use the MyTeams web portal.'
          : _blockedMessages[reason] ?? _blockedMessages['not_member']!;
      try {
        await _supabaseClient.auth.signOut();
      } catch (_) {}
      throw Exception(message);
    }
    return company['name']?.toString();
  }

  static const _sessionExpired = 'Your session has expired. Please sign in again.';

  /// forget the saved sign-in on this device only (the server has already refused it)
  Future<void> _dropSession() async {
    try {
      await _supabaseClient.auth.signOut(scope: supabase.SignOutScope.local);
    } catch (_) {}
  }

  @override
  Future<void> signOut() async {
    try {
      await _supabaseClient.auth.signOut();
    } on supabase.AuthException catch (e) {
      throw Exception(e.message);
    } catch (e) {
      throw Exception('An unexpected error occurred during signout: $e');
    }
  }

  @override
  Future<void> sendPasswordResetEmail({required String email}) async {
    try {
      await _supabaseClient.auth.resetPasswordForEmail(
        email,
        redirectTo: kIsWeb ? null : 'io.supabase.flutter://login-callback/',
      );
    } on supabase.AuthException catch (e) {
      throw Exception(e.message);
    } catch (e) {
      throw Exception('An unexpected error occurred: $e');
    }
  }



  @override
  Future<void> verifyOTP({
    required String email,
    required String token,
  }) async {
    try {
      await _supabaseClient.auth.verifyOTP(
        type: supabase.OtpType.recovery,
        email: email,
        token: token,
      );
    } on supabase.AuthException catch (e) {
      throw Exception(e.message);
    } catch (e) {
      throw Exception('An unexpected error occurred: $e');
    }
  }

  @override
  Future<void> resetPassword({required String newPassword}) async {
    try {
      await _supabaseClient.auth.updateUser(
        supabase.UserAttributes(password: newPassword),
      );
    } on supabase.AuthException catch (e) {
      throw Exception(e.message);
    } catch (e) {
      throw Exception('An unexpected error occurred: $e');
    }
  }

  @override
  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    try {
      final user = _supabaseClient.auth.currentUser;
      if (user == null || user.email == null) {
        throw Exception('No active authenticated session found.');
      }
      // Re-authenticate user to verify current password
      await _supabaseClient.auth.signInWithPassword(
        email: user.email!,
        password: currentPassword,
      );
      // Update to new password
      await _supabaseClient.auth.updateUser(
        supabase.UserAttributes(password: newPassword),
      );
    } on supabase.AuthException catch (e) {
      throw Exception(e.message);
    } catch (e) {
      throw Exception('Failed to change password: $e');
    }
  }


  @override
  AppUser? get currentUser {
    final user = _supabaseClient.auth.currentUser;
    if (user == null) return null;
      return AppUser(
        id: user.id, 
        email: user.email ?? '',
        authProvider: user.appMetadata['provider'] as String?,
      );
  }

  @override
  Stream<AppUser?> get authStateChanges {
    return _supabaseClient.auth.onAuthStateChange.map((authState) {
      final user = authState.session?.user;
      if (user == null) return null;
        return AppUser(
        id: user.id, 
        email: user.email ?? '',
        authProvider: user.appMetadata['provider'] as String?,
      );
    });
  }
}
