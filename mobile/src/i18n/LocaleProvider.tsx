import { createContext, PropsWithChildren, useContext, useMemo, useSyncExternalStore } from 'react';

import { TRANSLATIONS, TranslationKey } from './index';
import { getLocale, subscribeLocale } from './localeStore';
import { SupportedUiLocale } from './supportedLocales';

type LocaleContextValue = {
  locale: SupportedUiLocale;
  t: (key: TranslationKey) => string;
};

const LocaleContext = createContext<LocaleContextValue>({
  locale: 'en',
  t: (key) => TRANSLATIONS.en[key] ?? key,
});

// UI locale is independent of the language used to translate content.
export function LocaleProvider({ children }: PropsWithChildren) {
  const locale = useSyncExternalStore(subscribeLocale, getLocale);

  const value = useMemo<LocaleContextValue>(() => {
    const strings = TRANSLATIONS[locale] ?? TRANSLATIONS.en;
    return {
      locale,
      t: (key) => strings[key] ?? TRANSLATIONS.en[key] ?? key,
    };
  }, [locale]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useTranslation() {
  return useContext(LocaleContext);
}
