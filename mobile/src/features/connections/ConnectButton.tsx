import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { getOwnProfile, type Profile } from '@/features/profile/api';
import { useTranslation } from '@/i18n';
import { ApiError } from '@/lib/api';
import { getCached } from '@/lib/prefetchCache';
import { colors, spacing } from '@/theme';
import { listOutgoingRequests, sendConnectionRequest } from './api';

type Props = {
  viewerId?: string;
  recipientId?: string | null;
  style?: StyleProp<ViewStyle>;
  onMessage: (message: string) => void;
};

export function ConnectButton({ viewerId, recipientId, style, onMessage }: Props) {
  const { t } = useTranslation();
  const [sent, setSent] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const locked = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!recipientId || !viewerId) { setChecking(false); return; }
    let active = true;
    setChecking(true);
    listOutgoingRequests().then(rows => {
      if (active) setSent(rows.some(row => row.recipientId === recipientId));
    }).catch(() => {}).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [recipientId, viewerId]));

  async function connect(confirmed: boolean) {
    if (!viewerId || sent || locked.current) return;
    if (!recipientId) { onMessage(t('thought.anonymousAuthor')); return; }
    locked.current = true;
    setBusy(true);
    try {
      if (!confirmed) {
        const profile = getCached<Profile>('profile:' + viewerId) ?? await getOwnProfile().catch(() => null);
        if (!profile?.showIdentityOnContent) { setConfirming(true); return; }
      }
      setConfirming(false);
      await sendConnectionRequest(recipientId);
      setSent(true);
      onMessage('');
    } catch (err) {
      onMessage(err instanceof ApiError ? err.message : t('publicProfile.couldNotSendRequest'));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <>
    <Button label={t(sent ? 'connections.requestSent' : 'thought.connect')} style={style}
      variant={sent ? 'secondary' : 'brand'} disabled={sent || busy || checking}
      onPress={() => void connect(false)} />
    {confirming && <Modal transparent animationType="fade" onRequestClose={() => setConfirming(false)}>
      <View style={styles.backdrop}>
        <Card style={styles.dialog}>
          <Ionicons name="person-add-outline" size={28} color={colors.textPrimary} />
          <Text accessibilityRole="header" style={styles.title}>{t('connections.confirmTitle')}</Text>
          <Text style={styles.body}>{t('connections.confirmBody')}</Text>
          <Button variant="brand" label={t('connections.sendRequest')} onPress={() => void connect(true)} />
          <Button variant="ghost" label={t('profile.cancel')} onPress={() => setConfirming(false)} />
        </Card>
      </View>
    </Modal>}
  </>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.lg, backgroundColor: 'rgba(22,29,55,0.45)' },
  dialog: { width: '100%', maxWidth: 400, gap: spacing.sm, backgroundColor: '#FFFAF8' },
  title: { fontSize: 21, fontWeight: '600', color: colors.textPrimary },
  body: { fontSize: 16, color: colors.textSecondary, marginBottom: spacing.sm },
});
