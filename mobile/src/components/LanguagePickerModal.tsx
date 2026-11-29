import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTranslation, SUPPORTED_UI_LOCALES } from '@/i18n';
import { LANGUAGES } from '@/features/profile/languages';
import { colors, radius, spacing, typography } from '@/theme';

type Props = {
  selected: string | null;
  kind?: 'app' | 'translation';
  onSelect: (code: string) => void;
  /** Settings-row use (changing an already-set language) can be dismissed
   * without picking one; the mandatory first-time prompt can't — omit
   * onCancel there so there's no way out except choosing. */
  onCancel?: () => void;
};

export function LanguagePickerModal({ selected, kind = 'translation', onSelect, onCancel }: Props) {
  const { t } = useTranslation();
  const uiLanguages = kind === 'app';
  const choices = uiLanguages
    ? LANGUAGES.filter(item => (SUPPORTED_UI_LOCALES as readonly string[]).includes(item.code))
    : LANGUAGES;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        {onCancel && (
          <Pressable style={StyleSheet.absoluteFill} onPress={onCancel} accessibilityLabel="Close" />
        )}
        <View style={styles.card}>
          <Text style={styles.label}>{t(uiLanguages ? 'profile.defaultAppLanguage' : 'profile.defaultLanguage')}</Text>
          <Text style={styles.hint}>{t(uiLanguages ? 'profile.appLanguageHint' : 'profile.languageHint')}</Text>
          <ScrollView style={styles.list}>
            {choices.map((language) => (
              <Option
                key={language.code}
                label={language.label}
                active={selected === language.code}
                onPress={() => onSelect(language.code)}
              />
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function Option({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable style={styles.option} onPress={onPress} accessibilityRole="radio" accessibilityState={{ checked: active }}>
      <Text style={[styles.optionLabel, active && styles.optionLabelActive]}>{label}</Text>
      {active && <Text style={styles.check}>✓</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(16, 26, 53, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    maxHeight: '80%',
    backgroundColor: colors.background,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  label: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.lg,
    fontWeight: typography.weight.semibold,
    color: colors.textPrimary,
  },
  hint: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xs,
    color: colors.textSecondary,
  },
  list: {
    maxHeight: 320,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  optionLabel: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    color: colors.textSecondary,
  },
  optionLabelActive: {
    color: colors.textPrimary,
    fontWeight: typography.weight.semibold,
  },
  check: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    color: colors.accent,
    fontWeight: typography.weight.bold,
  },
});
