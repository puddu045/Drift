// The subset of profile/languages.ts LANGUAGES codes we currently ship real
// app-UI translations for. RTL languages (Arabic, Hebrew, Persian, Urdu) are
// deliberately excluded here until the app has layout mirroring.
export const SUPPORTED_UI_LOCALES = [
  'en',
  'es',
  'pt',
  'fr',
  'de',
  'it',
  'nl',
  'pl',
  'sv',
  'el',
  'tr',
  'ru',
  'uk',
  'hi',
  'bn',
  'pa',
  'gu',
  'mr',
  'ta',
  'te',
  'kn',
  'ml',
  'th',
  'vi',
  'id',
  'ms',
  'tl',
  'ko',
  'ja',
  'zh-CN',
  'zh-TW',
  'sw',
] as const;

export type SupportedUiLocale = (typeof SUPPORTED_UI_LOCALES)[number];

export function resolveUiLocale(appLanguage: string | null | undefined): SupportedUiLocale {
  if (appLanguage && (SUPPORTED_UI_LOCALES as readonly string[]).includes(appLanguage)) {
    return appLanguage as SupportedUiLocale;
  }
  return 'en';
}
