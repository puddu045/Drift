import { useCallback, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { cachedInbox, subscribeInbox } from '@/features/connections/preload';
import { getOwnProfile, Profile } from '@/features/profile/api';
import { useSession } from '@/features/auth/SessionProvider';
import { getCached } from '@/lib/prefetchCache';
import { colors, spacing } from '@/theme';


// Floats above every tab screen so Notifications and Profile stay reachable
// from anywhere, instead of taking up a tab of their own.
export function TopRightBar() {
  const router = useRouter();
  const darkBackdrop = usePathname() === '/destiny';
  const insets = useSafeAreaInsets();
  const userId = useSession().session?.user.id;
  // Reads the same live, realtime-patched inbox cache the Connections tab
  // badge does (see (tabs)/_layout.tsx's useUnreadMessageCount) instead of
  // its own focus-triggered fetch — a focus-only refetch here depends on
  // the tabs navigator itself regaining focus, which tapping a
  // notification doesn't reliably do (it routes straight to whatever
  // screen the notification is about, not back through this bar), so the
  // badge could outlive the item actually being marked read.
  const unread = useSyncExternalStore(subscribeInbox, () => {
    if (!userId) return 0;
    const inbox = cachedInbox(userId);
    if (!inbox) return 0;
    // Chat messages have their own badge on the Connections tab instead of
    // counting toward this bell.
    return inbox.notifications.filter((n) => n.type !== 'message' && !n.readAt).length;
  });
  const [profile, setProfile] = useState<Pick<Profile, 'displayName' | 'photoUrl'> | null>(
    () => getCached<Profile>('profile:' + userId) ?? null,
  );

  // Profile data changes rarely and has no realtime path of its own — a
  // focus-triggered refetch is fine for this one.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      getOwnProfile()
        .then((p) => {
          if (!cancelled) setProfile({ displayName: p.displayName, photoUrl: p.photoUrl });
        })
        .catch(() => {
          // No profile yet (first-run setup not completed) — keep the
          // default placeholder, same as Avatar does everywhere else.
        });
      return () => {
        cancelled = true;
      };
    }, []),
  );

  return (
    <View style={[styles.bar, { top: insets.top + spacing.xs }]}>
      <Pressable
        onPress={() => router.push('/notifications')}
        accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        style={styles.iconButton}
      >
        <Ionicons name="notifications-outline" size={24} color={darkBackdrop ? 'white' : colors.textPrimary} />
        {unread > 0 && <View style={styles.badge} />}
      </Pressable>
      <Pressable onPress={() => router.push('/profile')} accessibilityLabel="Profile" style={styles.iconButton}>
        <Avatar name={profile?.displayName} photoUrl={profile?.photoUrl} size={36} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    right: spacing.lg,
    flexDirection: 'row',
    gap: spacing.sm,
    zIndex: 10,
  },
  iconButton: {
    width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.danger,
    borderWidth: 1,
    borderColor: colors.surface,
  },
});
