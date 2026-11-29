/**
 * Per-company brand colours (GENERAL hook). The colours come from data
 * (company_settings.theme) - nothing here knows about any specific company.
 * No theme / invalid theme => the attribute and variables are removed and the
 * app keeps its default indigo look (see the html[data-brand] block in index.css).
 */
export interface BrandTheme {
  /** main brand colour, e.g. buttons, links (default #3949ab) */
  brand?: string;
  /** darker brand colour, e.g. headings, primary buttons (default #1a237e) */
  brand_dark?: string;
  /** hover shade of `brand` (default #303f9f) */
  brand_hover?: string;
  /** hover shade of `brand_dark` (default #283593) */
  brand_dark_hover?: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
const VARS = ['--brand', '--brand-dark', '--brand-hover', '--brand-dark-hover'];

export function applyBrandTheme(theme: BrandTheme | null | undefined): void {
  const root = document.documentElement;
  const ok = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

  if (!theme || !ok(theme.brand) || !ok(theme.brand_dark)) {
    root.removeAttribute('data-brand');
    VARS.forEach((v) => root.style.removeProperty(v));
    return;
  }
  root.style.setProperty('--brand', theme.brand);
  root.style.setProperty('--brand-dark', theme.brand_dark);
  root.style.setProperty('--brand-hover', ok(theme.brand_hover) ? theme.brand_hover : theme.brand);
  root.style.setProperty('--brand-dark-hover', ok(theme.brand_dark_hover) ? theme.brand_dark_hover : theme.brand_dark);
  root.setAttribute('data-brand', 'custom');
}
