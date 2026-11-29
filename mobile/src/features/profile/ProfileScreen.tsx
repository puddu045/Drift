import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { getCached, setCached } from '@/lib/prefetchCache';
import type { Profile } from './api';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { decode } from 'base64-arraybuffer';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EditFieldModal } from '@/components/EditFieldModal';
import { InterestsEditModal } from '@/components/InterestsEditModal';
import { LanguagePickerModal } from '@/components/LanguagePickerModal';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useSession } from '@/features/auth/SessionProvider';
import { listMuted, unmuteUser } from '@/features/mutes/api';
import {
  getMyInterestIds,
  getOwnProfile,
  getProfileStats,
  ProfileStats,
  getPublicProfile,
  getTranslationUsage,
  Interest,
  listInterests,
  setMyInterests,
  TranslationUsage,
  updatePreferences,
  upsertOwnProfile,
} from '@/features/profile/api';
import { languageLabel } from '@/features/profile/languages';
import { resolveUiLocale } from '@/i18n/supportedLocales';
import { useTranslation } from '@/i18n';
import { supabase } from '@/lib/supabase';
import { ApiError } from '@/lib/api';
import { colors, spacing, typography } from '@/theme';

type FieldKey = 'displayName' | 'bio' | null;

function describeError(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export function ProfileScreen() {
  const router = useRouter();
  const { t, locale } = useTranslation();
  const { session } = useSession();
  const cached = session && getCached<Profile>('profile:' + session.user.id);
  const FIELD_CONFIG: Record<
    Exclude<FieldKey, null>,
    {
      label: string;
      maxLength: number;
      multiline?: boolean;
      autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
      hint?: string;
    }
  > = {
    displayName: { label: t('profile.name'), maxLength: 60 },
    bio: { label: t('profile.bio'), maxLength: 280, multiline: true },
  };
  const [displayName, setDisplayName] = useState(cached?.displayName ?? '');
  const [bio, setBio] = useState(cached?.bio ?? '');
  const [stats, setStats] = useState<ProfileStats>();
  const [photoUrl, setPhotoUrl] = useState<string | null>(cached?.photoUrl ?? null);
  const [showIdentity, setShowIdentity] = useState(cached?.showIdentityOnContent ?? false);
  const [preferredLanguage, setPreferredLanguage] = useState<string | null>(cached?.preferredLanguage ?? null);
  const [appLanguage, setAppLanguage] = useState(() => resolveUiLocale(cached?.appLanguage));
  const [editingLanguage, setEditingLanguage] = useState<'app' | 'translation' | null>(null);
  const [loading, setLoading] = useState(!cached);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FieldKey>(null);
  const [allInterests, setAllInterests] = useState<Interest[]>([]);
  const [myInterestIds, setMyInterestIds] = useState<string[]>([]);
  const [editingInterests, setEditingInterests] = useState(false);
  const [mutedUsers, setMutedUsers] = useState<{ userId: string; name: string }[]>([]);
  const usageKey = session ? 'translationUsage:' + session.user.id : null;
  const [translationUsage, setTranslationUsage] = useState<TranslationUsage | null>(
    () => (usageKey ? getCached<TranslationUsage>(usageKey) ?? null : null),
  );

  useEffect(() => {
    getOwnProfile()
      .then((profile) => {
        setDisplayName(profile.displayName);
        setBio(profile.bio ?? '');
        setPhotoUrl(profile.photoUrl);
        setShowIdentity(profile.showIdentityOnContent);
        setPreferredLanguage(profile.preferredLanguage);
        setAppLanguage(resolveUiLocale(profile.appLanguage === undefined ? profile.preferredLanguage : profile.appLanguage));
      })
      .catch(err => setError(describeError(err, 'Could not load your profile.')))
      .finally(() => setLoading(false));
    getProfileStats().then(setStats).catch(() => {});
    listInterests().then(setAllInterests).catch(() => {});
    getMyInterestIds().then(setMyInterestIds).catch(() => {});
    getTranslationUsage()
      .then((usage) => {
        setTranslationUsage(usage);
        if (usageKey) setCached(usageKey, usage);
      })
      .catch(() => {});
    listMuted()
      .then((mutes) => {
        setMutedUsers(mutes.map((m) => ({ userId: m.mutedId, name: 'Muted user' })));
        mutes.forEach((m) => {
          getPublicProfile(m.mutedId)
            .then((profile) =>
              setMutedUsers((prev) =>
                prev.map((u) => (u.userId === m.mutedId ? { ...u, name: profile.displayName } : u)),
              ),
            )
            .catch(() => {});
        });
      })
      .catch(() => {});
  }, [usageKey]);

  const onUnmute = async (userId: string) => {
    setMutedUsers((prev) => prev.filter((u) => u.userId !== userId));
    await unmuteUser(userId);
  };

  const save = async (next: { displayName: string; bio: string }) => {
    setError(null);
    try {
      const profile = await upsertOwnProfile({
        displayName: next.displayName,
        bio: next.bio,
        photoUrl: photoUrl ?? undefined,
      });
      setDisplayName(profile.displayName);
      setBio(profile.bio ?? '');
    } catch (err) {
      setError(describeError(err, 'Could not save your profile.'));
    }
  };

  const onSaveField = async (value: string) => {
    if (editing === 'displayName' && !value.trim()) return;
    const next = {
      displayName: editing === 'displayName' ? value : displayName,
      bio: editing === 'bio' ? value : bio,
    };
    setEditing(null);
    await save(next);
  };

  const onToggleIdentity = async (value: boolean) => {
    setShowIdentity(value);
    await updatePreferences({ showIdentityOnContent: value });
  };

  const onSelectLanguage = async (code: string) => {
    const kind = editingLanguage;
    setEditingLanguage(null);
    setError(null);
    try {
      if (kind === 'app') {
        await updatePreferences({ appLanguage: code });
        setAppLanguage(resolveUiLocale(code));
      } else {
        await updatePreferences({ preferredLanguage: code });
        setPreferredLanguage(code);
      }
    } catch (err) {
      setError(describeError(err, 'Could not save your language preference.'));
    }
  };

  const onSaveInterests = async (ids: string[]) => {
    setMyInterestIds(ids);
    setEditingInterests(false);
    try {
      await setMyInterests(ids);
    } catch (err) {
      setError(describeError(err, 'Could not save your interests.'));
    }
  };

  const onPickPhoto = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Photo library access is needed to pick a profile photo.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.6,
      allowsEditing: true,
      aspect: [1, 1],
      base64: true,
    });
    if (result.canceled || !session) return;

    const asset = result.assets[0];
    if (!asset.base64) {
      setError('Could not read the selected photo.');
      return;
    }

    setUploadingPhoto(true);
    setError(null);
    const path = `${session.user.id}/avatar.jpg`;
    let newPhotoUrl: string;
    try {
      // React Native's Blob/File/FormData don't work reliably with Supabase
      // Storage uploads — this needs an ArrayBuffer from base64 data instead.
      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(path, decode(asset.base64), { contentType: 'image/jpeg', upsert: true });
      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from('avatars').getPublicUrl(path);
      newPhotoUrl = `${data.publicUrl}?t=${Date.now()}`;
    } catch {
      setError('Could not upload photo.');
      setUploadingPhoto(false);
      return;
    }

    setPhotoUrl(newPhotoUrl);
    try {
      await upsertOwnProfile({ displayName, bio: bio || undefined, photoUrl: newPhotoUrl });
    } catch (err) {
      setError(describeError(err, 'Photo uploaded, but could not save it to your profile.'));
    } finally {
      setUploadingPhoto(false);
    }
  };

  if (loading) return <ScreenContainer background="profile"><View style={styles.content}><Text style={styles.title}>{t('profile.title')}</Text><Text>{t('profile.loading')}</Text></View></ScreenContainer>;

  const interests = allInterests.filter(item => myInterestIds.includes(item.id)).map(item => item.name).join(', ');
  const counters = [
    { icon: 'pencil-outline', label: t('profile.thoughts'), value: stats?.thoughts },
    { icon: 'chatbubble-outline', label: t('thought.repliesTitle'), value: stats?.replies },
    { icon: 'heart-outline', label: t('connections.title'), value: stats?.connections },
  ] as const;

  return (
    <ScreenContainer background="profile">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()} style={styles.backButton} accessibilityRole="button" accessibilityLabel={t('common.back')}>
          <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text style={styles.title}>{t(locale === 'en' ? 'profile.myTitle' : 'profile.title')}</Text>
          <LinearGradient colors={['#FFF7DA', '#F6CBE6', '#F7DBEE']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
            style={styles.titleUnderline} />
        </View>

        <View style={styles.hero}>
          <Pressable accessibilityRole="button" accessibilityLabel={uploadingPhoto ? t('profile.uploading') : t('profile.changePhoto')}
            onPress={onPickPhoto} style={styles.avatarRing} disabled={uploadingPhoto}>
            <Avatar name={displayName} photoUrl={photoUrl} size={100} />
            <View style={styles.camera}>
              <Ionicons name="camera-outline" size={19} color={colors.textPrimary} />
            </View>
          </Pressable>
          <Text style={styles.author}>{displayName}</Text>
          {uploadingPhoto && <Text style={styles.hint}>{t('profile.uploading')}</Text>}
        </View>

        <View style={styles.counters}>
          {counters.map(counter => <View key={counter.icon} style={styles.counter}>
            <View style={styles.counterValue}>
              <Ionicons name={counter.icon} size={17} color={counter.icon === 'heart-outline' ? colors.danger : '#40476D'} />
              <Text style={styles.counterNumber}>{counter.value ?? '?'}</Text>
            </View>
            <Text style={styles.counterLabel}>{counter.label}</Text>
          </View>)}
        </View>

        <View style={styles.group}>
          <FieldRow icon="person-outline" label={t('profile.name')} value={displayName} onEdit={() => setEditing('displayName')} editLabel={t('profile.edit')} />
        </View>
        <View style={styles.group}>
          <FieldRow icon="chatbox-ellipses-outline" label={t('profile.bio')} value={bio || t('profile.notSet')} onEdit={() => setEditing('bio')} editLabel={t('profile.edit')} />
          <FieldRow icon="mail-outline" label={t('profile.email')} value={session?.user.email ?? ''} badge={t('profile.private')} hint={t('profile.emailHint')} divided />
          <FieldRow icon="heart-outline" label={t('profile.interests')} value={interests || t('profile.notSet')} onEdit={() => setEditingInterests(true)} editLabel={t('profile.edit')} divided />
          <FieldRow icon="globe-outline" label={t('profile.defaultAppLanguage')} value={languageLabel(appLanguage)}
            onEdit={() => setEditingLanguage('app')} editLabel={t('profile.edit')} divided />
          <FieldRow icon="globe-outline" label={t('profile.defaultLanguage')} value={languageLabel(preferredLanguage)}
            onEdit={() => setEditingLanguage('translation')} editLabel={t('profile.edit')} divided />
          <FieldRow label={t('profile.translationsUsedToday')} icon="language"
            value={translationUsage ? `${translationUsage.used} / ${translationUsage.limit}` : '? / ?'}
            hint={t('profile.translationsUsedHint')} divided />
        </View>

        <View style={[styles.group, styles.toggleRow]}>
          <Ionicons name="eye-off-outline" size={22} color="#40476D" />
          <Text style={styles.toggleLabel}>{t('profile.showIdentity')}</Text>
          <Switch accessibilityLabel={t('profile.showIdentity')} value={showIdentity} onValueChange={onToggleIdentity} />
        </View>

        {mutedUsers.length > 0 && (
          <View style={styles.mutedSection}>
            <Text style={styles.fieldLabel}>{t('profile.muted')}</Text>
            {mutedUsers.map((u) => (
              <View key={u.userId} style={[styles.group, styles.fieldRow]}>
                <Text style={styles.fieldValue}>{u.name}</Text>
                <Pressable onPress={() => onUnmute(u.userId)} accessibilityLabel={`${t('profile.unmute')} ${u.name}`}>
                  <Text style={styles.editLink}>{t('profile.unmute')}</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        <View style={styles.group}>
          <FieldRow icon="people-outline" value={t('profile.blockedUsers')} editLabel={t('profile.view')}
            onEdit={() => router.push('/blocked-users')} />
        </View>

        {error && <Text style={styles.error}>{error}</Text>}

        <Button label={t('profile.signOut')} variant="destructive" style={styles.signOut}
          labelColor="#A62E46" icon={<Ionicons name="log-out-outline" size={19} color="#A62E46" />} onPress={() => supabase.auth.signOut()} />
      </ScrollView>

      {editing && (
        <EditFieldModal
          visible
          label={FIELD_CONFIG[editing].label}
          value={editing === 'displayName' ? displayName : bio}
          maxLength={FIELD_CONFIG[editing].maxLength}
          required={editing === 'displayName'}
          multiline={FIELD_CONFIG[editing].multiline}
          autoCapitalize={FIELD_CONFIG[editing].autoCapitalize}
          hint={FIELD_CONFIG[editing].hint}
          onCancel={() => setEditing(null)}
          onSave={onSaveField}
        />
      )}

      {editingInterests && (
        <InterestsEditModal
          allInterests={allInterests}
          selectedIds={myInterestIds}
          onCancel={() => setEditingInterests(false)}
          onSave={onSaveInterests}
        />
      )}

      {editingLanguage && (
        <LanguagePickerModal
          kind={editingLanguage}
          selected={editingLanguage === 'app' ? appLanguage : preferredLanguage}
          onCancel={() => setEditingLanguage(null)}
          onSelect={onSelectLanguage}
        />
      )}
    </ScreenContainer>
  );
}

function FieldRow({ label, value, onEdit, editLabel, icon, badge, hint, divided }: {
  label?: string;
  value: string;
  onEdit?: () => void;
  editLabel?: string;
  icon?: keyof typeof Ionicons.glyphMap | 'language';
  badge?: string;
  hint?: string;
  divided?: boolean;
}) {
  return (
    <View style={[styles.fieldRow, divided && styles.divider]} accessibilityHint={hint}>
      {icon && <View style={styles.fieldIcon}>
        {icon === 'language' ? <MaterialIcons name="translate" size={20} color="#40476D" />
          : <Ionicons name={icon} size={20} color="#40476D" />}
      </View>}
      <View style={styles.fieldText}>
        {label && <Text style={styles.fieldLabel}>{label}</Text>}
        <Text style={styles.fieldValue}>{value}</Text>
      </View>
      {badge && <View style={styles.badge}>
        <Ionicons name="lock-closed-outline" size={13} color="#40476D" />
        <Text style={styles.fieldLabel}>{badge}</Text>
      </View>}
      {onEdit && <Pressable style={styles.edit} onPress={onEdit} accessibilityRole="button"
        accessibilityLabel={`${editLabel} ${label ?? value}`}>
        <Text style={styles.editLink}>{editLabel}</Text>
        <Ionicons name="chevron-forward" size={15} color="#40476D" />
      </Pressable>}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    alignSelf: 'center', width: '100%', maxWidth: 650,
    padding: spacing.lg,
    gap: spacing.md,
  },
  backButton: { width: 44, height: 44, justifyContent: 'center', marginLeft: -spacing.sm },
  titleBlock: { alignItems: 'flex-start', gap: 5 },
  titleUnderline: { width: '32%', maxWidth: 126, height: 4, borderRadius: 4, transform: [{ rotate: '-2deg' }] },
  title: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xl,
    fontWeight: typography.weight.bold,
    color: colors.textPrimary,
  },
  subtitle: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  hero: { alignItems: 'center', gap: spacing.sm },
  avatarRing: { padding: 6, borderRadius: 60, borderWidth: 1, borderColor: 'rgba(255,255,255,0.88)', backgroundColor: 'rgba(255,255,255,0.24)' },
  camera: { position: 'absolute', right: 1, bottom: 2, width: 33, height: 33, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F1EAFB' },
  author: { fontSize: 24, fontWeight: '700', color: colors.textPrimary, textAlign: 'center' },
  counters: { flexDirection: 'row', gap: spacing.sm },
  counter: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.sm, gap: 3,
    borderRadius: 28, borderWidth: 1, borderColor: 'rgba(255,255,255,0.7)', backgroundColor: 'rgba(255,252,255,0.28)' },
  counterValue: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  counterNumber: { fontWeight: '700', color: colors.textPrimary, fontSize: typography.size.md },
  counterLabel: { textAlign: 'center', color: '#40476D', fontSize: typography.size.xs },
  group: { borderRadius: 24, paddingHorizontal: spacing.md, backgroundColor: 'rgba(255,252,253,0.67)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.47)' },
  fieldRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  fieldIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.34)' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(56,43,82,0.20)' },
  edit: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 3 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#F1E4ED', borderRadius: 16, paddingHorizontal: 7, paddingVertical: 3 },
  signOut: { width: '85%', alignSelf: 'center', marginBottom: spacing.xl },
  fieldText: {
    flex: 1,
  },
  fieldLabel: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xs,
    color: colors.textSecondary,
  },
  fieldValue: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    color: colors.textPrimary,
    marginTop: 2,
  },
  editLink: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
    color: '#25466E',
  },
  hint: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xs,
    color: colors.textSecondary,
    marginTop: -spacing.xs,
  },
  toggleRow: {
    minHeight: 54,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  toggleLabel: {
    flex: 1,
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    color: colors.textSecondary,
  },
  mutedSection: {
    gap: spacing.xs,
  },
  error: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    color: colors.danger,
  },
});
