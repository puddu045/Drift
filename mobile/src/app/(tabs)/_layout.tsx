import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Tabs, useSegments } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { ColorValue, Platform, StyleSheet, Text, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

import { TopRightBar } from '@/components/TopRightBar';
import { useSession } from '@/features/auth/SessionProvider';
import { cachedInbox, subscribeInbox } from '@/features/connections/preload';
import { useTranslation } from '@/i18n';
import { colors, palette, spacing, typography } from '@/theme';

function useUnreadMessageCount(userId: string | undefined) {
  return useSyncExternalStore(subscribeInbox, () => {
    if (!userId) return 0;
    const inbox = cachedInbox(userId);
    if (!inbox) return 0;
    // Scoped to conversations that are actually in the Chats list — a stray
    // notification for a conversation that's no longer listed (e.g. an old
    // test connection) would otherwise inflate this total forever, with no
    // row anywhere for the user to open and clear it.
    return inbox.connections.reduce(
      (total, c) => total + (c.conversationId ? (inbox.badges[c.conversationId] ?? 0) : 0),
      0,
    );
  });
}

type IconName = keyof typeof Ionicons.glyphMap;
const systemNavigation = requireOptionalNativeModule<{ bottomButtonInset(): number | null }>('UnwrittenSystemNavigation');
type TabIconProps = { focused: boolean; color: ColorValue; size: number };

// The accent color (a light peach) nearly vanishes against this screen's own
// peach/pink sky background — icons and labels stay navy (colors.textPrimary)
// for guaranteed contrast regardless of what's behind them, and the selected
// tab gets a soft accent-colored circle behind its icon instead, which reads
// fine even at low opacity since it's contrast against the icon, not text
// against a busy photo.
function TabIcon({ name, size, focused }: { name: IconName } & TabIconProps) {
  return (
    <View style={[styles.iconWrap, focused && styles.iconWrapActive]}>
      <Ionicons name={name} color={colors.textPrimary} size={size} />
    </View>
  );
}

// Standard React Navigation tabBarIcon pattern — TabIcon above already has
// its own display name, so this wrapper closure doesn't need one. Swaps to
// the filled glyph when focused, same idea as a selected-state color swap.
function tabIcon(outlineName: IconName, filledName: IconName) {
  // eslint-disable-next-line react/display-name
  return (props: TabIconProps) => <TabIcon name={props.focused ? filledName : outlineName} {...props} />;
}

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  // Expo Go cannot load local native modules. Its safe-area inset still
  // distinguishes typical Android key rows from the smaller gesture strip.
  const buttonInset = Platform.OS === 'android'
    ? systemNavigation?.bottomButtonInset() ?? (insets.bottom > 24 ? insets.bottom : 0)
    : 0;
  const segments = useSegments();
  const inChat = segments[segments.length - 1] === '[conversationId]';
  const { t } = useTranslation();
  const userId = useSession().session?.user.id;
  const unreadMessages = useUnreadMessageCount(userId);
  return (
    <View style={{ flex: 1 }}>
      <Tabs
        safeAreaInsets={{ bottom: 0 }}
        screenOptions={({ route }) => ({
          headerShown: false,
          lazy: false,
          tabBarStyle: inChat && route.name === 'connections' ? { display: 'none' } : {
            position: 'absolute',
            left: spacing.md,
            right: spacing.md,
            bottom: Math.max(spacing.md, Math.min(buttonInset, insets.bottom)),
            height: 64,
            borderRadius: 28,
            borderTopWidth: 0,
            backgroundColor: route.name === 'destiny' ? 'rgba(255, 255, 255, 0.8)' : '#FCFAF9',
            boxShadow: '0px 4px 12px rgba(21,33,59,0.08)',
          },
          tabBarLabelPosition: 'below-icon',
          tabBarLabel: ({ children, color }) => (
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.label, { color }]}>{children}</Text>
          ),
          tabBarActiveTintColor: colors.textPrimary,
          tabBarInactiveTintColor: colors.textPrimary,
        })}
      >
        <Tabs.Screen
          name="index"
          options={{ title: t('tabs.universe'), tabBarIcon: tabIcon('planet-outline', 'planet') }}
        />
        <Tabs.Screen
          name="destiny"
          options={{ title: t('tabs.destiny'), tabBarHideOnKeyboard: true, tabBarIcon: tabIcon('star-outline', 'star') }}
        />
        <Tabs.Screen
          name="my-space"
          options={{ title: t('tabs.mySpace'), tabBarIcon: tabIcon('person-circle-outline', 'person-circle-outline') }}
        />
        <Tabs.Screen
          name="create"
          options={{
            title: t('tabs.create'),
            tabBarButton: () => null,
            // Hides its layout slot too — tabBarButton alone still reserves
            // an equal-width gap between Destiny and Connections.
            tabBarItemStyle: { display: 'none' },
            tabBarStyle: { display: 'none' },
          }}
        />
        <Tabs.Screen
          name="connections"
          options={{
            title: t('tabs.connections'),
            tabBarIcon: tabIcon('people-outline', 'people'),
            tabBarBadge: unreadMessages > 0 ? unreadMessages : undefined,
          }}
        />
      </Tabs>
      {!inChat && <TopRightBar />}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { maxWidth: '100%', fontFamily: typography.fontFamily, fontSize: typography.size.xs, fontWeight: typography.weight.medium },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapActive: {
    backgroundColor: `${palette.paleSky}CC`,
  },
});
