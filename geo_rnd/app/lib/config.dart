/// Test project settings, passed at build/run time so no keys live in git:
///   flutter run --dart-define-from-file=geo_rnd.env.json
/// (copy geo_rnd.env.example.json to geo_rnd.env.json and fill in the TEST project values).
class AppConfig {
  static const supabaseUrl = String.fromEnvironment('SUPABASE_URL');
  static const supabaseAnonKey = String.fromEnvironment('SUPABASE_ANON_KEY');

  static bool get isConfigured => supabaseUrl.isNotEmpty && supabaseAnonKey.isNotEmpty;
}
