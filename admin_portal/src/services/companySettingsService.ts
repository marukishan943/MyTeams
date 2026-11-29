import { supabase } from '../lib/supabase';
import type { ModuleVisibilityConfig, DashboardCardsConfig } from '../types/crm';
import type { BrandTheme } from '../lib/applyBrandTheme';

export const companySettingsService = {
  async fetchSettings(): Promise<{
    modules?: ModuleVisibilityConfig;
    cards?: DashboardCardsConfig;
    /** per-company feature flags; missing / null = every flag off */
    featureFlags?: Record<string, boolean>;
    /** per-company brand colours; missing / null = default look */
    theme?: BrandTheme;
    /** per-company "Optional Phone" switch (Settings → Customer Settings) */
    optionalPhone?: boolean;
    /** optional per-company automatic follow-up rules (flag `auto_followups`); missing = the app's defaults */
    followupRules?: unknown;
    /** "Contacts Duplicate" (Settings → Customer Settings): true = the same mobile number may be used again */
    contactsDuplicate?: boolean;
  } | null> {
    // 1. Try company_settings table if it exists
    try {
      const { data, error } = await supabase
        .from('company_settings')
        .select('*')
        .limit(1)
        .maybeSingle();

      if (!error && data) {
        return {
          modules: data.enabled_modules as ModuleVisibilityConfig | undefined,
          cards: data.dashboard_cards as DashboardCardsConfig | undefined,
          featureFlags: (data.feature_flags as Record<string, boolean> | null) ?? undefined,
          theme: (data.theme as BrandTheme | null) ?? undefined,
          optionalPhone: (data.customer_settings as { optional_phone?: boolean } | null)?.optional_phone === true,
          followupRules: (data as Record<string, unknown>).followup_rules ?? undefined,
          contactsDuplicate: (data.customer_settings as { contacts_duplicate?: boolean } | null)?.contacts_duplicate === true,
        };
      }
    } catch (_) {
      // Ignore and proceed to fallback
    }

    // 2. Fallback to SYS_CONFIG record in customers table (guaranteed cloud sync)
    try {
      const { data, error } = await supabase
        .from('customers')
        .select('company')
        .eq('customer_number', 'SYS_CONFIG')
        .maybeSingle();

      if (!error && data?.company) {
        const parsed = JSON.parse(data.company);
        return {
          modules: (parsed.modules || parsed) as ModuleVisibilityConfig | undefined,
          cards: parsed.cards as DashboardCardsConfig | undefined,
        };
      }
    } catch (e) {
      console.warn('Unable to reach SYS_CONFIG record in customers:', e);
    }

    return null;
  },

  async updateModuleVisibility(
    modules: ModuleVisibilityConfig,
    cards?: DashboardCardsConfig
  ): Promise<void> {
    // 1. Try company_settings table (best-effort)
    try {
      const { data: existing } = await supabase
        .from('company_settings')
        .select('id')
        .limit(1)
        .maybeSingle();

      const payload: Record<string, unknown> = {
        enabled_modules: modules,
        updated_at: new Date().toISOString(),
      };
      if (cards) {
        payload.dashboard_cards = cards;
      }

      if (existing?.id) {
        await supabase
          .from('company_settings')
          .update(payload)
          .eq('id', existing.id);
      } else {
        // company_id is filled in by the database (the signed-in user's company)
        await supabase.from('company_settings').insert([payload]);
      }
    } catch (_) {
      // If company_settings does not exist, silent continue to customer table fallback
    }

    // 2. Persist in SYS_CONFIG record in customers table for seamless sync across Web and Flutter Mobile
    try {
      const { data: existingConfig } = await supabase
        .from('customers')
        .select('id, company')
        .eq('customer_number', 'SYS_CONFIG')
        .maybeSingle();

      let currentPayload: Record<string, unknown> = {};
      if (existingConfig?.company) {
        try {
          currentPayload = JSON.parse(existingConfig.company);
        } catch (_) {}
      }

      const updatedCompanyJson = JSON.stringify({
        ...currentPayload,
        modules,
        ...(cards ? { cards } : {}),
      });

      if (existingConfig?.id) {
        await supabase
          .from('customers')
          .update({
            company: updatedCompanyJson,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingConfig.id);
      } else {
        await supabase.from('customers').insert([
          {
            customer_number: 'SYS_CONFIG',
            name: '__SYSTEM_SETTINGS__',
            company: updatedCompanyJson,
            phone: '0000000000',
            category: 'Other',
            status: 'Active',
            country: 'India',
            created_by: 'SYSTEM',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ]);
      }
    } catch (e) {
      console.warn('Could not persist visibility config to customers SYS_CONFIG:', e);
    }
  },
};
