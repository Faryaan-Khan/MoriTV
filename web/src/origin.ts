import type { Lang, Origin } from '../../shared/protocol.ts';
import { REGION_NAMES } from './i18n.ts';

/** Windows has no flag emoji, so flags are pictures. Each is only fetched when it is shown. */
const FLAGS = import.meta.glob<string>('../../node_modules/flag-icons/flags/4x3/??.svg', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
});

/** Browsers do not know country names in Kreol, and French ones are what people here use. */
const COUNTRY_NAMES: Record<Lang, Intl.DisplayNames> = {
  mfe: new Intl.DisplayNames('fr', { type: 'region' }),
  fr: new Intl.DisplayNames('fr', { type: 'region' }),
  en: new Intl.DisplayNames('en', { type: 'region' }),
};

function countryName(lang: Lang, code: string): string {
  if (code === 'MU') return lang === 'mfe' ? 'Moris' : lang === 'fr' ? 'Maurice' : 'Mauritius';
  return COUNTRY_NAMES[lang].of(code) ?? code;
}

export function originName(lang: Lang, from: Origin): string {
  return from.region ? REGION_NAMES[lang][from.region] : countryName(lang, from.country);
}

/** The flag, then the country, or the part of Mauritius. */
export function originLabel(lang: Lang, from: Origin): Node[] {
  const src = FLAGS[`../../node_modules/flag-icons/flags/4x3/${from.country.toLowerCase()}.svg`];
  const name = document.createTextNode(originName(lang, from));
  if (!src) return [name];
  const flag = new Image(20, 15);
  flag.className = 'flag';
  flag.src = src;
  // The text already says the country, unless it names a part of Mauritius.
  flag.alt = from.region ? countryName(lang, from.country) : '';
  return [flag, name];
}
