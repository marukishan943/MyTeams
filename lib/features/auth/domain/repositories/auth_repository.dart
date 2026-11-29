import '../entities/app_user.dart';

/// Contract defining the authentication business logic interface.
abstract class AuthRepository {
  /// Sign in an existing user using email and password.
  Future<AppUser> signInWithEmail({
    required String email,
    required String password,
  });

  /// Checks the signed-in account may use the app (same check as the web portal: an active team member of an
  /// active, paid-up company). Signs out and throws a readable message when it may not.
  /// Returns the company name, or null when the check could not be made (e.g. no internet).
  Future<String?> verifyAccess();

  /// Sign out the current user.
  Future<void> signOut();

  /// Send a password reset email/OTP to the user.
  Future<void> sendPasswordResetEmail({
    required String email,
  });

  /// Verify OTP token sent to the user's email.
  Future<void> verifyOTP({
    required String email,
    required String token,
  });

  /// Update the current user's password to a new one.
  Future<void> resetPassword({
    required String newPassword,
  });

  /// Change current user password (re-authenticates with currentPassword).
  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  });

  /// Get the currently authenticated user, or null if none.
  AppUser? get currentUser;

  /// Stream to listen to real-time auth state updates.
  Stream<AppUser?> get authStateChanges;
}

