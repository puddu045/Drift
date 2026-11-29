import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { LanguagePickerModal } from '@/components/LanguagePickerModal';
import { ScreenContainer } from '@/components/ScreenContainer';
import { TextField } from '@/components/TextField';
import { useTranslation } from '@/i18n';
import { ApiError } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { colors, spacing, typography } from '@/theme';
import { completeOwnProfile } from './api';
import { BirthDatePicker } from './BirthDatePicker';
import { languageLabel } from './languages';

function isAdult(date: string) {
  const now = new Date();
  const birthday = new Date(date);
  const age = now.getUTCFullYear() - birthday.getUTCFullYear();
  const beforeBirthday = now.getUTCMonth() < birthday.getUTCMonth()
    || (now.getUTCMonth() === birthday.getUTCMonth() && now.getUTCDate() < birthday.getUTCDate());
  return age - Number(beforeBirthday) >= 18;
}

export function ProfileSetupScreen({ onComplete }: { onComplete: (appLanguage: string | null) => void }) {
  const { t, locale } = useTranslation();
  const [name, setName] = useState('');
  const [birthDate, setBirthDate] = useState<string | null>(null);
  const [appLanguage, setAppLanguage] = useState<string>(locale);
  const [translationLanguage, setTranslationLanguage] = useState<string | null>(null);
  const [picker, setPicker] = useState<'app' | 'translation' | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const ageError = !!birthDate && !isAdult(birthDate);

  const save = async () => {
    if (saving || !name.trim() || !birthDate || ageError || !translationLanguage) return;
    setSaving(true);
    setError('');
    try {
      const profile = await completeOwnProfile({
        displayName: name.trim(), dateOfBirth: birthDate, appLanguage, preferredLanguage: translationLanguage,
      });
      onComplete(profile.appLanguage);
    } catch (err) {
      setError(err instanceof ApiError && (err.status === 404 || /username/i.test(err.message))
        ? t('profile.setupServerUpdate')
        : err instanceof ApiError ? err.message : t('profile.couldNotLoad'));
    } finally {
      setSaving(false);
    }
  };

  return <ScreenContainer background="profile">
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>{t('profile.setupTitle')}</Text>
      <Text style={styles.hint}>{t('profile.setupSubtitle')}</Text>
      <TextField label={t('profile.name')} accessibilityLabel={t('profile.name')}
        value={name} onChangeText={setName} maxLength={60} autoCapitalize="words" />
      <View style={styles.group}>
        <BirthDatePicker value={birthDate} onChange={setBirthDate} />
        <Text style={ageError ? styles.error : styles.hint}>
          {t(ageError ? 'profile.dateOfBirthTooYoung' : 'profile.dateOfBirthHint')}
        </Text>
      </View>
      <View style={styles.group}>
        <Text style={styles.hint}>{t('profile.defaultAppLanguage')}</Text>
        <Button label={languageLabel(appLanguage)} variant="secondary" onPress={() => setPicker('app')} />
        <Text style={styles.hint}>{t('profile.appLanguageHint')}</Text>
      </View>
      <View style={styles.group}>
        <Text style={styles.hint}>{t('profile.defaultLanguage')}</Text>
        <Button label={translationLanguage ? languageLabel(translationLanguage) : t('profile.chooseOne')}
          variant="secondary" onPress={() => setPicker('translation')} />
        <Text style={styles.hint}>{t('profile.languageHint')}</Text>
      </View>
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <Button label={t('profile.createProfile')} variant="brand" onPress={() => void save()}
        disabled={saving || !name.trim() || !birthDate || ageError || !translationLanguage} />
      <Button label={t('profile.signOut')} variant="ghost" disabled={saving} onPress={() => void supabase.auth.signOut()} />
    </ScrollView>
    {picker && <LanguagePickerModal kind={picker} selected={picker === 'app' ? appLanguage : translationLanguage}
      onCancel={() => setPicker(null)} onSelect={code => {
        if (picker === 'app') setAppLanguage(code);
        else setTranslationLanguage(code);
        setPicker(null);
      }} />}
  </ScreenContainer>;
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 540, alignSelf: 'center', padding: spacing.lg, gap: spacing.md },
  title: { fontSize: typography.size.xl, fontWeight: typography.weight.bold, color: colors.textPrimary },
  hint: { fontSize: typography.size.sm, color: colors.textSecondary },
  group: { gap: spacing.xs },
  error: { fontSize: typography.size.sm, color: '#A32946' },
});
