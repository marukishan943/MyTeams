/** Country names with their international dialling code (digits only, no +). Used by the country / phone dropdowns. */
export interface CountryInfo {
  name: string;
  dial: string;
}

const RAW =
  'India|91,Afghanistan|93,Albania|355,Algeria|213,Argentina|54,Armenia|374,Australia|61,Austria|43,Azerbaijan|994,' +
  'Bahrain|973,Bangladesh|880,Belarus|375,Belgium|32,Bhutan|975,Bolivia|591,Bosnia and Herzegovina|387,Botswana|267,' +
  'Brazil|55,Brunei|673,Bulgaria|359,Cambodia|855,Cameroon|237,Canada|1,Chile|56,China|86,Colombia|57,Costa Rica|506,' +
  'Croatia|385,Cuba|53,Cyprus|357,Czech Republic|420,Denmark|45,Ecuador|593,Egypt|20,Estonia|372,Ethiopia|251,' +
  'Fiji|679,Finland|358,France|33,Georgia|995,Germany|49,Ghana|233,Greece|30,Hong Kong|852,Hungary|36,Iceland|354,' +
  'Indonesia|62,Iran|98,Iraq|964,Ireland|353,Israel|972,Italy|39,Ivory Coast|225,Japan|81,Jordan|962,Kazakhstan|7,' +
  'Kenya|254,Kuwait|965,Kyrgyzstan|996,Laos|856,Latvia|371,Lebanon|961,Libya|218,Lithuania|370,Luxembourg|352,' +
  'Madagascar|261,Malawi|265,Malaysia|60,Maldives|960,Malta|356,Mauritius|230,Mexico|52,Moldova|373,Mongolia|976,' +
  'Morocco|212,Mozambique|258,Myanmar|95,Namibia|264,Nepal|977,Netherlands|31,New Zealand|64,Nigeria|234,Norway|47,' +
  'Oman|968,Pakistan|92,Palestine|970,Panama|507,Paraguay|595,Peru|51,Philippines|63,Poland|48,Portugal|351,' +
  'Qatar|974,Romania|40,Russia|7,Rwanda|250,Saudi Arabia|966,Senegal|221,Serbia|381,Singapore|65,Slovakia|421,' +
  'Slovenia|386,Somalia|252,South Africa|27,South Korea|82,Spain|34,Sri Lanka|94,Sudan|249,Sweden|46,Switzerland|41,' +
  'Syria|963,Taiwan|886,Tajikistan|992,Tanzania|255,Thailand|66,Tunisia|216,Turkey|90,Turkmenistan|993,Uganda|256,' +
  'Ukraine|380,United Arab Emirates|971,United Kingdom|44,United States|1,Uruguay|598,Uzbekistan|998,Venezuela|58,' +
  'Vietnam|84,Yemen|967,Zambia|260,Zimbabwe|263';

export const COUNTRY_LIST: CountryInfo[] = RAW.split(',').map((s) => {
  const [name, dial] = s.split('|');
  return { name, dial };
});

export const dialOfCountry = (name?: string): string | undefined =>
  COUNTRY_LIST.find((c) => c.name.toLowerCase() === (name || '').trim().toLowerCase())?.dial;

/** Distinct dial codes, longest first so "+971" is matched before "+97". */
const DIALS_LONGEST_FIRST = [...new Set(COUNTRY_LIST.map((c) => c.dial))].sort((a, b) => b.length - a.length);

/** Split a stored phone ("+971 501234567") into dial code and number. Numbers without "+" keep `fallbackDial`. */
export function splitPhone(phone: string | undefined, fallbackDial = '91'): { dial: string; number: string } {
  const p = (phone || '').trim();
  if (p.startsWith('+')) {
    const digits = p.slice(1).replace(/[^\d]/g, '');
    const hit = DIALS_LONGEST_FIRST.find((d) => digits.startsWith(d));
    if (hit) return { dial: hit, number: digits.slice(hit.length) };
  }
  return { dial: fallbackDial, number: p };
}

/** Phone as it is stored: "+<dial> <number>", or '' when no number was typed. */
export const joinPhone = (dial: string, number: string): string => {
  const n = number.trim();
  return n ? `+${dial} ${n}` : '';
};
