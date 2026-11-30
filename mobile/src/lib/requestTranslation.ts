import { Alert } from 'react-native';
import { languageLabel } from '@/features/profile/languages';
import { TRANSLATIONS } from '@/i18n';
import { getLocale } from '@/i18n/localeStore';
import { api } from './api';

type Result = { translatedText: string; language: string; confirmTranslation?: boolean; alreadyOriginal?: boolean };

export async function requestTranslation(path: string, body?: object) {
  const result = await api.post<Result>(path, body);
  if (!result.confirmTranslation) return result;
  const strings = TRANSLATIONS[getLocale()];
  const different = await new Promise<boolean>(resolve => {
    Alert.alert(strings['translation.originalLanguage'], undefined, [
      { text: languageLabel(result.language), style: 'cancel', onPress: () => resolve(false) },
      { text: strings['translation.otherLanguage'], onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
  if (!different) return result;
  return api.post<Result>(path + '?confirmedTarget=' + encodeURIComponent(result.language), body);
}
