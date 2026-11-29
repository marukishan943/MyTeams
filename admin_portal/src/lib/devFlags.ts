/**
 * Local testing only: `localStorage['mt-dev-flags'] = '{"task_manager":true,"auto_followups":true}'` switches those
 * feature flags on in the dev server (npm run dev) without touching the database. In a production build
 * (`import.meta.env.DEV` is false) this always returns nothing, so it can never change the live site.
 */
export function devFlagOverrides(): Record<string, boolean> {
  if (!import.meta.env.DEV) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem('mt-dev-flags') || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}
