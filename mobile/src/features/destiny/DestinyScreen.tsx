import { ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, AppState, Keyboard, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useFonts, PlayfairDisplay_400Regular_Italic } from '@expo-google-fonts/playfair-display';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useSession } from '@/features/auth/SessionProvider';
import { preloadInbox } from '@/features/connections/preload';
import { REALTIME_EVENTS } from '@/features/realtime/events';
import { updatePreferences } from '@/features/profile/api';
import { onReconnect, onRealtimeEvent } from '@/features/realtime/socket';
import { REPORT_REASONS } from '@/features/thoughts/reportReasons';
import { useReducedMotion } from '@/features/universe/useReducedMotion';
import { useTranslation } from '@/i18n';
import { floatingTabBarSpace, spacing } from '@/theme';
import { DailyDestiny, decideEncounter, DestinyField, Encounter, getDestinyHistory, getEncounter, reportEncounter, submitDestiny, translateDestiny } from './api';
import { cachedDestiny, cacheDestiny, preloadDestiny } from './preload';

function Stars({ size }: { size: number }) {
  const reduced = useReducedMotion();
  const [shimmer] = useState(() => new Animated.Value(0.55));
  useEffect(() => {
    if (reduced) return;
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(shimmer, { toValue: 1, duration: 1800, useNativeDriver: true }),
      Animated.timing(shimmer, { toValue: 0.55, duration: 1800, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [reduced, shimmer]);
  return <View style={styles.stars} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Text style={[styles.star, { fontSize: size, lineHeight: size + 5 }]}>✧</Text>
    <Animated.View style={[styles.thread, { opacity: shimmer }]} />
    <Animated.Text style={[styles.star, { fontSize: size, lineHeight: size + 5, opacity: shimmer }]}>✦</Animated.Text>
  </View>;
}

const STATUS_COPY_KEYS = {
  waiting: 'destiny.statusCopy.waiting',
  matched: 'destiny.statusCopy.matched',
  connected: 'destiny.statusCopy.connected',
  completed: 'destiny.statusCopy.completed',
  expired: 'destiny.statusCopy.expired',
} as const satisfies Record<Encounter['status'], string>;

const STATUS_LABEL_KEYS = {
  waiting: 'destiny.statusLabel.waiting',
  matched: 'destiny.statusLabel.matched',
  connected: 'destiny.statusLabel.connected',
  completed: 'destiny.statusLabel.completed',
  expired: 'destiny.statusLabel.expired',
} as const satisfies Record<Encounter['status'], string>;

// REPORT_REASONS values are sent to the backend as-is (English) — only the
// displayed label is translated.
const REPORT_REASON_KEYS: Record<string, 'reportReason.spam' | 'reportReason.harassment' | 'reportReason.harmfulContent' | 'reportReason.other'> = {
  Spam: 'reportReason.spam',
  Harassment: 'reportReason.harassment',
  'Harmful content': 'reportReason.harmfulContent',
  Other: 'reportReason.other',
};

export function DestinyScreen() {
  const userId = useSession().session?.user.id;
  const { t, locale } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ encounterId?: string }>();
  const [fonts] = useFonts({ PlayfairDisplay_400Regular_Italic });
  const [today, setToday] = useState(() => userId ? cachedDestiny(userId) : undefined);
  const [input, setInput] = useState('');
  const [prefersFeeling, setFeeling] = useState(true);
  const feeling = prefersFeeling && (!today || today.supportsFeelings === true);
  const [feelingDraft, setFeelingDraft] = useState('');
  const draft = feeling ? feelingDraft : input;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Encounter[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [selected, setSelected] = useState<Encounter | null>(null);
  const [reportKey, setReportKey] = useState<string>();
  const [reportedKey, setReportedKey] = useState<string>();
  type Translations = Partial<Record<DestinyField, string>>;
  const [translationState, setTranslationState] = useState<{ key?: string; values: Translations }>({ values: {} });
  const [now, setNow] = useState(() => Date.now());
  const [height, setHeight] = useState(680);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const answerInput = useRef<ComponentRef<typeof TextInput>>(null);
  const version = useRef(0);
  const [showEarlier,setShowEarlier] = useState(false);
  const [previousQuestion, setPreviousQuestion] = useState<{questionId:string;text:string}>();
  const formDay = useRef(today?.day);
  const receiveToday = useCallback((value: DailyDestiny) => {
    if (value.day !== formDay.current) {
      setPreviousQuestion(undefined);
      setShowEarlier(false);
      setInput('');
      setFeeling(true);
      setFeelingDraft('');
      formDay.current = value.day;
    }
    setToday(value);
  }, []);
  const activeEntry = selected ?? today?.entry;
  const entry = activeEntry?.status === 'waiting' && Date.parse(activeEntry.expiresAt) <= now
    ? { ...activeEntry, status: 'expired' as const } : activeEntry;

  const entryKey = entry?.encounterId ?? entry?.day ?? previousQuestion?.questionId ?? today?.day;
  const reporting = !!entryKey && entryKey === reportKey;
  const reported = !!entryKey && entryKey === reportedKey;
  const translations = translationState.key === entryKey ? translationState.values : {};
  function showTranslation(field: DestinyField, text?: string) {
    setTranslationState(previous => ({
      key: entryKey, values: { ...(previous.key === entryKey ? previous.values : {}), [field]: text },
    }));
  }
  const nextAt = today ? Date.parse(today.nextQuestionAt) : 0;

  const refresh = useCallback((force = false) => {
    if (!userId) return;
    const request = ++version.current;
    void preloadDestiny(userId, force).then(value => {
      if (version.current === request) { receiveToday(value); setError(''); }
    }).catch(err => {
      if (version.current === request) setError(err instanceof Error ? err.message : t('destiny.errorLoad'));
    });
  }, [userId, t, receiveToday]);

  useEffect(() => onReconnect(() => refresh(true)), [refresh]);

  useFocusEffect(useCallback(() => {
    refresh();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') { setNow(Date.now()); refresh(true); }
    });
    return () => { clearInterval(timer); appState.remove(); };
  }, [refresh]));

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  useEffect(() => {
    if (!keyboardVisible || !answerInput.current?.isFocused()) return;
    const frame = requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [height, keyboardVisible]);

  useEffect(() => {
    if (!nextAt) return;
    const timer = setTimeout(() => refresh(true), Math.max(0, nextAt - Date.now()) + 100);
    return () => clearTimeout(timer);
  }, [nextAt, refresh]);

  useEffect(() => {
    if (!userId) return;
    return onRealtimeEvent<{ encounterId?: string; event?: string }>(REALTIME_EVENTS.destinyChanged, event => {
      if (event.event === 'test_reset') {
        formDay.current = undefined;
        setSelected(null);
        setHistory(null);
        setReportKey(undefined);
        setReportedKey(undefined);
        setTranslationState({ values: {} });
      }
      refresh(true);
      if (event.event === 'connected') void preloadInbox(userId, true).catch(() => {});
      if (event.encounterId) {
        void getEncounter(event.encounterId).then(value => {
          setSelected(current => current?.day === value.day ? value : current);
          setHistory(current => current?.map(item => item.day === value.day ? value : item) ?? null);
        }).catch(() => {});
      }
    });
  }, [userId, refresh]);

  useFocusEffect(useCallback(() => {
    const id = params.encounterId;
    if (!id) return;
    let active = true;
    void getEncounter(id).then(value => {
      if (active) { setSelected(value); router.setParams({ encounterId: undefined }); }
    }).catch(() => {
      if (active) { setError(t('destiny.errorEncounterUnavailable')); router.setParams({ encounterId: undefined }); }
    });
    return () => { active = false; };
  }, [params.encounterId, router, t]));

  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : t('destiny.errorGeneric')); }
    finally { setBusy(false); }
  }

  function applyToday(value: DailyDestiny) {
    version.current++;
    if (userId) cacheDestiny(userId, value);
    receiveToday(value);
  }

  function loadHistory(before?: string) {
    return act(async () => {
      const result = await getDestinyHistory(before);
      setHistory(items => before ? [...(items ?? []), ...result.entries] : result.entries);
      setNextBefore(result.nextBefore);
    });
  }

  function translate(field: DestinyField, id?: string) {
    if (translations[field]) {
      showTranslation(field);
    } else {
      void act(async () => {
        const result = await translateDestiny(field, id, !id ? previousQuestion?.questionId : undefined);
        if (!result.alreadyOriginal) showTranslation(field, result.translatedText);
      });
    }
  }

  function translationControl(field: 'question' | 'stranger', id?: string) {
    const label = translations[field] ? t('common.showOriginal') : t('common.translate');
    return (
      <Pressable style={styles.translateRow} accessibilityRole="button" accessibilityLabel={label}
        disabled={busy} onPress={() => translate(field, id)}>
        <Text style={styles.link}>{label}</Text>
        <MaterialIcons name="translate" size={14} color={styles.link.color} />
      </Pressable>
    );
  }

  const quote = fonts ? styles.serif : undefined;
  const seconds = Math.max(0, Math.ceil((nextAt - now) / 1000));
  const countdown = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  const browsing = history !== null && !selected;
  // Use the measured space inside the safe area so navigation keys, landscape,
  // and short phones all get the same spacing treatment.
  const tabClearance = keyboardVisible ? 0 : floatingTabBarSpace - spacing.md;
  const room = Math.max(0, Math.min(1, (height - tabClearance - 520) / 150));
  const gap = Math.round(7 + 7 * room);
  const centerDailyForm = room === 1 && !keyboardVisible && !!today && !entry && !browsing;
  return (
    <ScreenContainer background="twilight">
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled"
        onLayout={event => setHeight(event.nativeEvent.layout.height)}
        contentContainerStyle={[styles.content, { gap, paddingBottom: tabClearance + gap }]}>
        <View style={styles.toolbar}>
          {selected || browsing ? <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} style={styles.icon}
            onPress={() => selected ? setSelected(null) : setHistory(null)}>
            <Ionicons name="chevron-back" color="white" size={23} />
          </Pressable> : <Pressable accessibilityRole="button" accessibilityLabel={t('destiny.historyTitle')} style={styles.icon}
            onPress={() => void loadHistory()}>
            <Ionicons name="time-outline" color="white" size={23} />
          </Pressable>}
        </View>
        <View style={[{ gap }, (centerDailyForm || (!browsing && entry?.status === 'waiting')) && styles.centerContent]}>
          {!browsing && <Stars size={Math.round(25 + 6 * room)} />}
          <Text style={[styles.title, quote, { fontSize: Math.round(23 + 3 * room) }]}>{browsing ? t('destiny.historyTitle')
            : t((entry ? entry.mode === 'feeling' : feeling) ? 'destiny.title' : 'destiny.heroTitle')}</Text>
          {!browsing && !selected && !entry?.profile && <Text style={[styles.heading, { lineHeight: Math.round(21 + 3 * room) }]}>
            {t(entry ? 'destiny.tagline' : feeling ? 'destiny.feelingIntro' : 'destiny.questionIntro')}
          </Text>}
          {!browsing && !selected && !!entry && !entry.profile && <Text style={styles.muted}>{t('destiny.taglineSub')}</Text>}
          {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
          {browsing && <>
            {today && <View style={styles.profile}>
              <Text style={[styles.text, { flex: 1 }]}>{t('destiny.reminders')}</Text>
              <Switch accessibilityLabel={t('destiny.reminders')} value={today.notifyDestiny} disabled={busy}
                onValueChange={notifyDestiny => void act(async () => {
                  await updatePreferences({ notifyDestiny });
                  applyToday({ ...today, notifyDestiny });
                })} />
            </View>}
            {!history.length && <Text style={styles.muted}>{t('destiny.historyEmpty')}</Text>}
            {history.map(item => <Pressable key={item.day} accessibilityRole="button" style={styles.glass} onPress={() => {
              if (item.encounterId) void act(async () => setSelected(await getEncounter(item.encounterId!)));
              else setSelected(item);
            }}>
              <Text style={styles.muted}>{new Date(item.day).toLocaleDateString(undefined, { timeZone: 'UTC' })} · {t(STATUS_LABEL_KEYS[item.status])}</Text>
              <Text style={styles.text}>{item.mode === 'feeling' ? t('destiny.feelingPrompt') : item.question}</Text>
            </Pressable>)}
            {!!nextBefore && <Button label={t('destiny.loadMore')} variant="secondary" disabled={busy} onPress={() => void loadHistory(nextBefore)} />}
          </>}
          {!browsing && !entry && !today && !error && <ActivityIndicator color="white" />}
          {!browsing && !entry && !today && !!error && <Button label={t('destiny.tryAgain')} variant="secondary" onPress={() => refresh(true)} />}
          {!browsing && !entry && today && <>
            {today.supportsFeelings && today.acceptingAnswers && <View style={styles.actions}>
              {[true, false].map(value => <Pressable key={String(value)} accessibilityRole="button" disabled={busy}
                accessibilityState={{ selected: value === feeling }} onPress={() => setFeeling(value)}
                style={[styles.modeButton, value === feeling && styles.modeSelected]}>
                <Text style={styles.muted}>{value ? t('destiny.shareFeeling') : t('destiny.todaysQuestion')}</Text>
              </Pressable>)}
            </View>}
            <View style={[styles.glass, { padding: Math.round(12 + 4 * room), gap: Math.round(5 + 4 * room) }]}>
              {!feeling && previousQuestion && <Text style={styles.muted}>{t('destiny.previousQuestion')}</Text>}
              <Text style={[styles.question, quote, { lineHeight: Math.round(26 + 4 * room) }]}>{feeling ? t('destiny.feelingPrompt') : translations.question ?? previousQuestion?.text ?? today.question}</Text>
              {!feeling && translationControl('question')}
              {today.acceptingAnswers && <>
                <TextInput ref={answerInput} value={draft} onChangeText={feeling ? setFeelingDraft : setInput} multiline maxLength={250}
                  style={[styles.input, { height: Math.round(68 + 28 * room) }]}
                  accessibilityLabel={t(feeling ? 'destiny.feelingPrompt' : 'destiny.yourAnswer')} placeholder={t(feeling ? 'compose.placeholder' : 'destiny.answerPlaceholder')} placeholderTextColor="#E4DDED" />
                <Text style={styles.counter}>{draft.length} / 250</Text>
              </>}
            </View>
            {today.acceptingAnswers ? <>
              <Button label={t('destiny.submit')} variant="secondary" disabled={busy || !draft.trim()}
                onPress={() => void act(async () => { applyToday(await submitDestiny(today.day, draft.trim(), feeling ? undefined : previousQuestion?.questionId, feeling ? 'feeling' : 'question')); setInput(''); setFeelingDraft(''); })} />
              <Text style={styles.muted}>{t('destiny.answersRevealed')}</Text>
            </> : <Text style={styles.muted}>{t('destiny.paused')}</Text>}
            {today.acceptingAnswers && !feeling && !input && (!!today.previousQuestions?.length || previousQuestion) && <>
              <Text accessibilityRole="button" style={styles.link}
                accessibilityState={{expanded:showEarlier}}
                onPress={()=>setShowEarlier(value=>!value)}>{t('destiny.previousQuestions')}</Text>
              {showEarlier && <View style={styles.glass}>
                {previousQuestion && <Text accessibilityRole="button" style={styles.link}
                  onPress={()=>{setPreviousQuestion(undefined);setShowEarlier(false);}}>{t('destiny.todaysQuestion')}</Text>}
                {today.previousQuestions?.map(q=><Text key={q.questionId} accessibilityRole="button" style={styles.link}
                  onPress={()=>{setPreviousQuestion(q);setShowEarlier(false);scroll.current?.scrollTo({y:0,animated:false});}}>{q.text}</Text>)}
              </View>}
            </>}
          </>}
          {!browsing && entry && <>
            <Text accessibilityLiveRegion="polite" style={styles.heading}>{entry.status === 'matched' && entry.profile
              ? t('destiny.namedMatch').replace('{name}', () => entry.profile!.name) : t(STATUS_COPY_KEYS[entry.status])}</Text>
            {entry.profile && entry.similarity != null && <Text style={styles.muted}>
              {t('destiny.answerSimilarity').replace('{score}', entry.similarity.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 0 }))}
            </Text>}
            <View style={styles.glass}>
              <Text style={[styles.question, quote]}>{entry.mode === 'feeling' ? t('destiny.feelingPrompt') : translations.question ?? entry.question}</Text>
              {entry.mode !== 'feeling' && !!entry.encounterId && translationControl('question', entry.encounterId)}
              <Text style={styles.section}>{t('destiny.yourAnswer')}</Text>
              <Text style={styles.text}>{entry.answer}</Text>
              {!!entry.encounterId && !!entry.strangerAnswer && <>
                <View style={styles.stranger}>
                  {entry.profile ? <Pressable style={styles.profile} accessibilityRole="button"
                    accessibilityLabel={entry.profile.name + ', ' + t('thought.viewProfile')}
                    onPress={() => router.push({ pathname: '/profiles/[userId]', params: { userId: entry.profile!.id } })}>
                    <Avatar size={44} name={entry.profile.name} photoUrl={entry.profile.photoUrl} />
                    <Text style={[styles.section, { flexShrink: 1 }]}>{entry.profile.name}</Text>
                    <Ionicons name="chevron-forward" color="white" size={16} />
                  </Pressable> : <Text style={styles.section}>{t('destiny.theirAnswer')}</Text>}
                  <Text style={styles.text}>{translations.stranger ?? entry.strangerAnswer}</Text>
                  {translationControl('stranger', entry.encounterId)}
                </View>
              </>}
            </View>
            {!!entry.profile?.conversationId && <Button label={t('destiny.openChat')} variant="secondary" onPress={() => router.push({
              pathname: '/(tabs)/connections/[conversationId]', params: { conversationId: entry.profile!.conversationId! },
            })} />}
            {entry.status === 'matched' && !!entry.encounterId && <>
              {entry.choseConnect ? <Text style={styles.muted}>{t('connections.requestSent')}</Text> :
                <View style={styles.actions}>
                  {[true, false].map(connect => <Button key={String(connect)} label={connect
                    ? t(entry.receivedRequest ? 'connections.acceptConnection' : 'destiny.connect')
                    : t(entry.receivedRequest ? 'connections.decline' : 'destiny.letGo')}
                    variant={connect ? 'secondary' : 'brand'} disabled={busy} style={styles.action}
                    onPress={() => void act(async () => {
                      const value = await decideEncounter(entry.encounterId!, connect);
                      if (selected) setSelected(value);
                      if (today?.entry?.day === value.day) applyToday({ ...today, entry: value });
                      setHistory(items => items?.map(item => item.day === value.day ? value : item) ?? null);
                      if (value.status === 'connected' && userId) void preloadInbox(userId, true).catch(() => {});
                    })} />)}
                </View>}
            </>}
            {!!entry.encounterId && !!entry.strangerAnswer && (reported ? <Text style={styles.muted}>{t('destiny.reportSubmitted')}</Text> :
              reporting ? <View style={styles.actions}>{REPORT_REASONS.map(reason => <Button key={reason}
                label={t(REPORT_REASON_KEYS[reason])} variant="brand" disabled={busy} onPress={() => void act(async () => {
                  await reportEncounter(entry.encounterId!, reason); setReportedKey(entryKey); setReportKey(undefined);
                })} />)}</View> : <Text style={styles.link} accessibilityRole="button" onPress={() => setReportKey(entryKey)}>{t('destiny.reportAnswer')}</Text>)}
            {!!nextAt && <Text style={styles.muted}>{t('destiny.nextQuestionIn')} {countdown}</Text>}
          </>}
          {busy && <ActivityIndicator color="white" />}
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, width: '100%', maxWidth: 540, alignSelf: 'center', paddingHorizontal: spacing.lg },
  modeButton: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center', borderRadius: 22, borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)' },
  modeSelected: { backgroundColor: 'rgba(27,21,54,0.65)', borderColor: '#FFF4DE' },
  centerContent: { flexGrow: 1, justifyContent: 'center' },
  toolbar: { height: 46, alignItems: 'flex-start' },
  icon: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  stars: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4 },
  star: { color: '#FFF4DE', textShadowColor: '#FFE3A9', textShadowRadius: 12 },
  thread: { width: 55, height: 1, backgroundColor: '#F5DECB', transform: [{ rotate: '-8deg' }] },
  title: { color: '#FFF9F4', textAlign: 'center' },
  serif: { fontFamily: 'PlayfairDisplay_400Regular_Italic' },
  heading: { color: '#FFF9F4', fontWeight: '600', fontSize: 17, lineHeight: 24, textAlign: 'center' },
  muted: { color: '#FAEAF3', fontSize: 13, textAlign: 'center' },
  error: { color: '#FFDDE4', textAlign: 'center' },
  text: { color: '#FFF9F4', fontSize: 16, lineHeight: 23 },
  link: { color: '#FFF4E7', textAlign: 'center', textDecorationLine: 'underline', paddingVertical: 5 },
  translateRow: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 4 },
  question: { color: '#FFF9F4', textAlign: 'center', fontSize: 22, lineHeight: 30 },
  glass: { borderRadius: 24, backgroundColor: 'rgba(27,21,54,0.55)', borderColor: 'rgba(255,255,255,0.34)', borderWidth: 1, padding: 16, gap: 9 },
  input: { color: 'white', padding: 12, textAlignVertical: 'top', borderRadius: 14, backgroundColor: 'rgba(16,11,40,0.38)', fontSize: 16 },
  counter: { alignSelf: 'flex-end', color: '#F3E9F3', fontSize: 12 },
  section: { color: '#FCE0C8', fontWeight: '700' },
  stranger: { backgroundColor: 'rgba(255,239,226,0.14)', padding: 12, borderRadius: 14, gap: 6 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  action: { flexGrow: 1 },
});
