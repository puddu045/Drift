import { PillGradient } from '@/components/PillGradient';
import { FlyingPlane } from '@/components/FlyingPlane';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { MoodId } from '@/theme';
import { UnwrittenWordmark } from '@/components/UnwrittenWordmark';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, ImageBackground, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';

import { getOwnProfile } from '@/features/profile/api';
import { useFonts, PlayfairDisplay_500Medium } from '@expo-google-fonts/playfair-display';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useTranslation } from '@/i18n';
import { translateThought, type Thought } from '@/features/thoughts/api';
import { useTranslatable } from '@/lib/useTranslatable';
import { LanguagePickerModal } from '@/components/LanguagePickerModal';
import { ApiError } from '@/lib/api';
import { getCached, setCached } from '@/lib/prefetchCache';
import { MODE_CACHE_KEYS, Mode, ModeData, loadFeed } from './feed';
import { useSession } from '@/features/auth/SessionProvider';
import { colors, floatingTabBarSpace, radius, spacing, typography } from '@/theme';

import { ThoughtDetailOverlay } from './ThoughtDetailOverlay';


function engagementLabel(thought: Thought, notified: boolean) {
  const label = thought._count ? `♡  ${thought._count.reactions}` : thought.mood;
  return notified ? label + '  /  New activity' : label;
}

const moodGradients: Record<MoodId, readonly [string, string, string]> = {
  love: ['#FFF5EE', '#F2DCE6', '#E7D8EC'], deep: ['#EEF0FF', '#DDDDF1', '#CDDDE9'],
  happy: ['#FFF9D9', '#FBE7BF', '#F7D5C4'], reflective: ['#EDF7F4', '#D4E9E4', '#DADFEF'],
  hopeful: ['#FFF4DC', '#F4E4F3', '#D4E6F9'], random: ['#EAF6FA', '#EFDBE8', '#FCE6D0'],
  lonely: ['#EDF0FA', '#DBE1EF', '#D6CFE6'], curious: ['#E0F5FF', '#DBE8F3', '#F6E2D4'],
};
const landscapes: Record<MoodId, number> = {
  love: require('../../../assets/unwritten-meadow.jpg'), hopeful: require('../../../assets/unwritten-meadow.jpg'),
  lonely: require('../../../assets/drift-sky-pastel.webp'), reflective: require('../../../assets/drift-sky-pastel.webp'),
  happy: require('../../../assets/drift-sky-day.webp'), curious: require('../../../assets/unwritten-meadow.jpg'),
  deep: require('../../../assets/drift-sky-day.webp'), random: require('../../../assets/drift-sky-pastel.webp'),
};

function UniverseHeader({ personal = false, name = '' }: { personal?: boolean; name?: string }) {
  const { t } = useTranslation();
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t('universe.greetingMorning') : hour < 18 ? t('universe.greetingAfternoon') : t('universe.greetingEvening');
  return <View style={styles.header}>
    <UnwrittenWordmark size={34} />
    <Text style={styles.title}>{personal ? t('tabs.mySpace') : greeting + (name ? ', ' + name : '')}</Text>
    <Text style={styles.subtitle}>{personal ? t('mySpace.subtitle') : t('universe.subtitleWorld')}</Text>
  </View>;
}

function FeedLoading({ mode = 'world' }: { mode?: Mode }) {
  const { t } = useTranslation();
  return <View style={styles.centered}>
    <FlyingPlane />
    <Text accessibilityLiveRegion="polite" style={styles.subtitle}>
      {mode === 'world' ? t('universe.loadingWorld') : mode === 'mine' ? t('universe.loadingMine') : t('universe.loadingInteractions')}
    </Text>
  </View>;
}

export function UniverseStartupScreen() {
  return <ScreenContainer floatingTabBar background="none">
    <UniverseHeader />
    <View style={styles.field}><FeedLoading /></View>
  </ScreenContainer>;
}

function FeedCard({ thought, featured = false, fontsLoaded, notified, canTranslate, onOpen }: {
  thought: Thought; featured?: boolean; fontsLoaded: boolean; notified: boolean;
  canTranslate: boolean; onOpen: (thought: Thought, translated: boolean) => void;
}) {
  const { t } = useTranslation();
  const translation = useTranslatable(() => translateThought(thought.id));
  const text = translation.text ?? thought.text;
  const caption = engagementLabel(thought, notified);
  return <View style={featured ? styles.featureFrame : styles.tile}>
    <Pressable accessibilityRole="button" style={featured ? undefined : styles.tileBody}
      onPress={() => onOpen(thought, translation.showingTranslation)}>
      {featured ? <ImageBackground source={landscapes[thought.mood]} style={styles.feature}>
        <Text style={[styles.quote, fontsLoaded && { fontFamily: 'PlayfairDisplay_500Medium' }]}>&ldquo;{text}&rdquo;</Text>
        <Text style={styles.caption}>{caption}</Text>
      </ImageBackground> : <>
        <LinearGradient pointerEvents="none" colors={moodGradients[thought.mood]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: 22 }]} />
        <Text numberOfLines={5} style={styles.tileText}>{text}</Text>
        <Text style={[styles.caption, canTranslate && { paddingRight: 32 }]}>{caption}</Text>
      </>}
    </Pressable>
    {canTranslate && <Pressable accessibilityRole="button" accessibilityLabel={t(translation.showingTranslation ? 'common.showOriginal' : 'common.translate')}
      accessibilityState={{ selected: translation.showingTranslation, busy: translation.loading }}
      disabled={translation.loading} onPress={translation.toggle} style={styles.cardTranslate}>
      <MaterialIcons name="translate" size={19} color={translation.showingTranslation ? colors.accent : colors.textPrimary} />
    </Pressable>}
    {translation.error && <Text accessibilityRole="alert" style={styles.subtitle}>{translation.error}</Text>}
    {translation.needsLanguage && <LanguagePickerModal selected={null} onSelect={translation.onLanguageChosen} onCancel={translation.dismissLanguagePrompt} />}
  </View>;
}

export function UniverseScreen({ personal = false }: { personal?: boolean }) {
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ mode?: string }>();
  const userId = useSession().session?.user.id;
  const mode: Mode = personal ? (params.mode === 'interactions' ? 'interactions' : 'mine') : 'world';
  const [name, setName] = useState('');
  const [fontsLoaded] = useFonts({ PlayfairDisplay_500Medium });
  const MODES: { id: Mode; label: string }[] = [
    { id: 'mine', label: t('universe.modeMine') },
    { id: 'interactions', label: t('universe.modeInteractions') },
  ];
  useFocusEffect(useCallback(() => {
    if (personal) return;
    let active = true;
    getOwnProfile().then(profile => {
      if (active) setName(profile.displayName.trim().split(/\s+/)[0]);
    }).catch(() => {});
    return () => { active = false; };
  }, [personal]));

  const [selected, setSelected] = useState<Thought | null>(null);
  const [openTranslated, setOpenTranslated] = useState(false);
  function openThought(thought: Thought, translated: boolean) {
    setOpenTranslated(translated);
    setSelected(thought);
  }
  const initialData = getCached<ModeData>(MODE_CACHE_KEYS[mode] + ':' + userId);
  const [thoughts, setThoughts] = useState<Thought[]>(() => initialData?.thoughts ?? []);
  const [notifiedIds, setNotifiedIds] = useState<Set<string>>(() => initialData?.notifiedIds ?? new Set());
  const [loading, setLoading] = useState(() => initialData === undefined);
  const [error, setError] = useState<string | null>(null);


  // Only "My Thoughts" pins notified bubbles to the top — World and My
  // Interactions keep the usual loosely-random placement.
  const ordered = useMemo(() => {
    if (mode !== 'mine' || notifiedIds.size === 0) return thoughts;
    const notified = thoughts.filter((t) => notifiedIds.has(t.id));
    const rest = thoughts.filter((t) => !notifiedIds.has(t.id));
    return [...notified, ...rest];
  }, [thoughts, notifiedIds, mode]);



  // Refetch whenever the Universe tab regains focus (e.g. after posting a new
  // thought from Create), and whenever the mode toggle changes.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const cacheKey = MODE_CACHE_KEYS[mode] + ':' + userId;
      const cached = getCached<ModeData>(cacheKey);
      if (cached) {
        // Show the last known data for this mode immediately instead of a
        // spinner, then still refresh in the background below.
        setThoughts(cached.thoughts);
        setNotifiedIds(cached.notifiedIds);
        setLoading(false);
      } else {
        setThoughts([]);
        setNotifiedIds(new Set());
        setLoading(true);
      }
      setError(null);

      if (!userId) return;
      loadFeed(mode, userId)
        .then((result) => {
          if (cancelled) return;
          setThoughts(result.thoughts);
          setNotifiedIds(result.notifiedIds);
          setCached(cacheKey, result);
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof ApiError ? err.message : t('universe.couldNotLoad'));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });

      return () => {
        cancelled = true;
      };
    }, [mode, userId, t]),
  );

  return (
    <ScreenContainer floatingTabBar background="none">
      <UniverseHeader personal={personal} name={name} />

      {personal && <View style={styles.modeRow}>
        {MODES.map((m) => (
          <Pressable
            key={m.id}
            style={[styles.modePill, mode === m.id && styles.modePillActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m.id }}
            onPress={() => router.setParams({ mode: m.id })}
          >
            {mode === m.id && <PillGradient />}
            <Text style={[styles.modeLabel, mode === m.id && styles.modeLabelActive]}>{m.label}</Text>
          </Pressable>
        ))}
      </View>}

      <View style={styles.field}>
        {loading && thoughts.length === 0 && (
          <FeedLoading mode={mode} />
        )}
        {error && (
          <View style={styles.centered}>
            <Text style={styles.subtitle}>{error}</Text>
          </View>
        )}
        {!loading && !error && thoughts.length === 0 && (
          <View style={styles.centered}>
            {mode === 'mine' && <FlyingPlane />}
            <Text style={styles.subtitle}>
              {mode === 'mine'
                ? t('universe.emptyMine')
                : mode === 'interactions'
                  ? t('universe.emptyInteractions')
                  : t('universe.emptyWorld')}
            </Text>
          </View>
        )}
        <ScrollView contentContainerStyle={styles.feed}>
          {ordered[0] && <FeedCard key={ordered[0].id} thought={ordered[0]} featured fontsLoaded={fontsLoaded}
            notified={notifiedIds.has(ordered[0].id)} canTranslate={mode === 'world'} onOpen={openThought} />}
          <View style={styles.grid}>
            {ordered.slice(1).map(thought => <FeedCard key={thought.id} thought={thought} fontsLoaded={fontsLoaded}
              notified={notifiedIds.has(thought.id)} canTranslate={mode === 'world'} onOpen={openThought} />)}
          </View>
        </ScrollView>
      </View>

      {mode === 'mine' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('universe.createThought')}
          onPress={() => router.navigate('/(tabs)/create')}
          style={styles.fab}
        >
          <PillGradient tone="brand" />
          <Ionicons name="add" size={28} color="#FFFFFF" />
        </Pressable>
      )}

      {selected && (
        <ThoughtDetailOverlay
          thought={selected}
          initialShowTranslation={openTranslated}
          onClose={() => setSelected(null)}
          onDeleted={() => {
            setThoughts((prev) => prev.filter((t) => t.id !== selected.id));
            setSelected(null);
          }}
        />
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  feed: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  featureFrame: { borderRadius: 22, boxShadow: '0px 3px 10px rgba(35,42,68,0.14)' },
  feature: { minHeight: 205, padding: 26, borderRadius: 22, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', gap: 12 },
  quote: { color: '#131D39', fontSize: 16, lineHeight: 23, textAlign: 'center', letterSpacing: -0.35 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { boxShadow: '0px 3px 8px rgba(35,42,68,0.12)', width: '48%', borderRadius: 22 },
  cardTranslate: { position: 'absolute', bottom: 2, right: 2, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  tileBody: { flexGrow: 1, minHeight: 125, borderRadius: 22, padding: 16, justifyContent: 'space-between', gap: 12 },
  tileText: { color: colors.textPrimary, fontSize: 16, lineHeight: 21 },
  caption: { color: colors.textPrimary, fontSize: 12, textTransform: 'capitalize' },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  title: {
    fontFamily: typography.fontFamily,
    marginTop: 18,
    fontSize: 23,
    letterSpacing: -0.5,
    fontWeight: typography.weight.bold,
    color: colors.textPrimary,
  },
  subtitle: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  modeRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  modePill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
    alignItems: 'center',
  },
  modePillActive: {
    borderColor: '#294D72',
    backgroundColor: '#204B76',
    shadowColor: colors.accent,
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  modeLabel: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
    color: colors.textSecondary,
  },
  modeLabelActive: {
    color: '#FFFFFF',
    fontWeight: typography.weight.semibold,
  },
  field: {
    flex: 1,
  },
  centered: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    // Absolute positioning here is relative to the screen's full height,
    // not the content box shrunk by floatingTabBar's paddingBottom — so this
    // needs the tab bar's own reserved space plus a visible gap above it,
    // or the FAB sits low enough to render under/behind the tab bar.
    bottom: floatingTabBarSpace + spacing.sm,
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.textPrimary,
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
});
