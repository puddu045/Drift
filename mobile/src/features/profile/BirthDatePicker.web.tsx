import { useTranslation } from '@/i18n';
import { colors } from '@/theme';

export function BirthDatePicker({ value, onChange }: { value: string | null; onChange: (value: string | null) => void }) {
  const { t } = useTranslation();
  const today = new Date();
  const max = [today.getFullYear(), today.getMonth() + 1, today.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
  return (
    <label style={{ display: 'grid', gap: 4, color: colors.textSecondary, fontSize: 14 }}>
      {t('profile.dateOfBirth')}
      <input type="date" min="1900-01-01" max={max} value={value ?? ''}
        onChange={event => onChange(event.target.value || null)}
        style={{ minHeight: 48, border: `1px solid ${colors.border}`, borderRadius: 14, padding: '0 16px',
          background: 'transparent', color: colors.textPrimary, fontSize: 16 }} />
    </label>
  );
}
