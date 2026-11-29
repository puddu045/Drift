import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Keyboard, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { useTranslation } from '@/i18n';
import { colors, spacing } from '@/theme';

type Props = { value: string | null; onChange: (value: string | null) => void };

function localDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function calendarDate(date: Date) {
  return [String(date.getFullYear()), String(date.getMonth() + 1), String(date.getDate())]
    .map(part => part.padStart(2, '0')).join('-');
}

export function BirthDatePicker({ value, onChange }: Props) {
  const { t, locale } = useTranslation();
  const [draft, setDraft] = useState<Date | null>(null);
  const today = new Date();
  const minimumDate = localDate('1900-01-01');
  const label = t('profile.dateOfBirth');
  const formatted = value ? localDate(value).toLocaleDateString(locale, { dateStyle: 'medium' }) : t('profile.selectDate');

  const open = () => {
    Keyboard.dismiss();
    const initial = value ? localDate(value) : new Date(today.getFullYear() - 25, 0, 1, 12);
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: initial, mode: 'date', display: 'spinner', minimumDate, maximumDate: today,
        onValueChange: (_event, date) => onChange(calendarDate(date)),
      });
    } else {
      setDraft(initial);
    }
  };

  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityValue={{ text: formatted }}
      style={styles.trigger} onPress={open}>
      <Text style={styles.value}>{formatted}</Text>
      <Ionicons name="calendar-outline" size={21} color={colors.textPrimary} />
    </Pressable>
    {draft && <Modal transparent animationType="fade" onRequestClose={() => setDraft(null)}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.value}>{label}</Text>
          <DateTimePicker value={draft} mode="date" display="spinner" minimumDate={minimumDate} maximumDate={today}
            onValueChange={(_event, date) => setDraft(date)} />
          <Button label={t('profile.confirmDate')} variant="brand"
            onPress={() => { onChange(calendarDate(draft)); setDraft(null); }} />
          <Button label={t('profile.cancel')} variant="ghost" onPress={() => setDraft(null)} />
        </View>
      </View>
    </Modal>}
  </View>;
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  label: { color: colors.textSecondary, fontSize: 14 },
  value: { color: colors.textPrimary, fontSize: 16 },
  trigger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48,
    borderColor: colors.border, borderWidth: 1, borderRadius: 14, paddingHorizontal: spacing.md },
  backdrop: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: 'rgba(16,26,53,0.48)' },
  card: { width: '100%', maxWidth: 360, alignSelf: 'center', borderRadius: 22, gap: spacing.sm,
    padding: spacing.md, backgroundColor: colors.background },
});
