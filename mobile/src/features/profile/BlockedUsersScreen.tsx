import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Avatar } from '@/components/Avatar';
import { Card } from '@/components/Card';
import { ScreenContainer } from '@/components/ScreenContainer';
import { listBlocked, unblockUser } from '@/features/blocks/api';
import { getPublicProfile, PublicProfile } from '@/features/profile/api';
import { colors, spacing, typography } from '@/theme';

type BlockedUser = { userId: string; profile: PublicProfile | null };

export function BlockedUsersScreen() {
  const router = useRouter();
  const [blocked, setBlocked] = useState<BlockedUser[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listBlocked()
      .then((blocks) => {
        if (cancelled) return;
        setBlocked(blocks.map((b) => ({ userId: b.blockedId, profile: null })));
        blocks.forEach((b) => {
          getPublicProfile(b.blockedId)
            .then((profile) => {
              if (cancelled) return;
              setBlocked((prev) => prev?.map((u) => (u.userId === b.blockedId ? { ...u, profile } : u)) ?? prev);
            })
            .catch(() => {});
        });
      })
      .catch(() => {
        if (!cancelled) setBlocked([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onUnblock = async (userId: string) => {
    setBlocked((prev) => prev?.filter((u) => u.userId !== userId) ?? prev);
    await unblockUser(userId);
  };

  return (
    <ScreenContainer background="haze">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} accessibilityLabel="Back">
          <Text style={styles.back}>‹ Back</Text>
        </Pressable>
        <Text style={styles.title}>Blocked Users</Text>
      </View>
      <FlatList
        data={blocked ?? []}
        keyExtractor={(item) => item.userId}
        contentContainerStyle={[styles.list, (blocked?.length ?? 0) === 0 && styles.listEmpty]}
        ListEmptyComponent={
          blocked !== null ? <Text style={styles.empty}>You haven’t blocked anyone.</Text> : undefined
        }
        renderItem={({ item }) => (
          <Card style={[styles.card, styles.row]}>
            <Avatar name={item.profile?.displayName} photoUrl={item.profile?.photoUrl} />
            <Text style={styles.name}>{item.profile?.displayName ?? 'Blocked user'}</Text>
            <Pressable onPress={() => onUnblock(item.userId)} accessibilityLabel={`Unblock ${item.profile?.displayName ?? 'this user'}`}>
              <Text style={styles.unblockLink}>Unblock</Text>
            </Pressable>
          </Card>
        )}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.xs,
  },
  back: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    color: '#25466E',
  },
  title: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xl,
    fontWeight: typography.weight.bold,
    color: colors.textPrimary,
  },
  list: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  listEmpty: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  card: {
    backgroundColor: '#FFFCFA',
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  name: {
    flex: 1,
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    color: colors.textPrimary,
  },
  unblockLink: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
    color: '#25466E',
  },
  empty: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    color: colors.textSecondary,
    fontStyle: 'italic',
  },
});
