import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { OnboardingCarousel } from '@/features/auth/OnboardingCarousel';
import { Stack } from 'expo-router';
import { ActivityIndicator, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { ProfileSetupScreen } from '@/features/profile/ProfileSetupScreen';
import { getOwnProfile } from '@/features/profile/api';
import { ApiError } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { setAppLanguage } from '@/i18n/localeStore';
import { ScreenContainer } from '@/components/ScreenContainer';
import { AuthScreen } from '@/features/auth/AuthScreen';
import { SessionProvider, useSession } from '@/features/auth/SessionProvider';
import { WelcomeScreen } from '@/features/auth/WelcomeScreen';
import { useInboxRealtimeSync } from '@/features/connections/preload';
import { usePushRegistration } from '@/features/notifications/usePushRegistration';
import { useRealtimeConnection } from '@/features/realtime/useRealtimeConnection';
import { LocaleProvider, useTranslation } from '@/i18n';
import { usePrefetchTabs } from '@/lib/usePrefetchTabs';
import { colors, spacing } from '@/theme';

function RootNavigator() {
  const { session, loading } = useSession();
  const userId = session?.user.id;
  useEffect(() => {
    if (!loading && !userId) setAppLanguage('en');
  }, [loading, userId]);

  // Pre-auth flow: Welcome (sunset background, picks a mode) → AuthScreen
  // (the actual sign-in/sign-up form). Not an Expo Router route of its own
  // since there's nothing to deep-link to before a session exists.
  const [authStep, setAuthStep] = useState<'welcome' | 'tour' | 'form'>('welcome');
  const [tourSeen, setTourSeen] = useState<boolean | null>(null);
  useEffect(() => {
    AsyncStorage.getItem('unwritten.onboarding.v1').then(value => setTourSeen(value === 'done')).catch(() => setTourSeen(false));
  }, []);
  const [formMode, setFormMode] = useState<'sign-in' | 'sign-up'>('sign-in');

  if (loading) return <ScreenContainer />;
  if (!session) {
    if (tourSeen === null) return <ScreenContainer />;
    if (authStep === 'tour') return <OnboardingCarousel onFinish={() => {
      setTourSeen(true);
      void AsyncStorage.setItem('unwritten.onboarding.v1', 'done').catch(() => {});
      setAuthStep('form');
    }} />;
    if (authStep === 'welcome') {
      return (
        <WelcomeScreen
          onGetStarted={() => {
            setFormMode('sign-up');
            setAuthStep(tourSeen ? 'form' : 'tour');
          }}
          onSignIn={() => {
            setFormMode('sign-in');
            setAuthStep('form');
          }}
        />
      );
    }
    return <AuthScreen initialMode={formMode} onBack={() => setAuthStep('welcome')} />;
  }

  return <SignedInNavigator key={session.user.id} userId={session.user.id} />;
}

function SignedInNavigator({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'checking' | 'required' | 'ready' | 'failed'>('checking');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void getOwnProfile().then(profile => {
      if (!active) return;
      // Older servers return only the translation language.
      setAppLanguage(profile.appLanguage === undefined ? profile.preferredLanguage : profile.appLanguage);
      setStatus('ready');
    }).catch(err => {
      if (active) setStatus(err instanceof ApiError && err.status === 404 ? 'required' : 'failed');
    });
    return () => { active = false; };
  }, [attempt, userId]);

  if (status === 'ready') return <AppNavigator userId={userId} />;
  if (status === 'required') return <ProfileSetupScreen onComplete={appLanguage => {
    setAppLanguage(appLanguage);
    setStatus('ready');
  }} />;
  return <ScreenContainer background="profile">
    <View style={{ flex: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.md }}>
      {status === 'checking' ? <ActivityIndicator accessibilityLabel={t('profile.loading')} color={colors.textPrimary} /> : <>
        <Text accessibilityRole="alert">{t('profile.couldNotLoad')}</Text>
        <Button label={t('profile.retry')} variant="brand" onPress={() => {
          setStatus('checking');
          setAttempt(value => value + 1);
        }} />
        <Button label={t('profile.signOut')} variant="ghost" onPress={() => void supabase.auth.signOut()} />
      </>}
    </View>
  </ScreenContainer>;
}

function AppNavigator({ userId }: { userId: string }) {
  usePushRegistration(true);
  useRealtimeConnection(true);
  usePrefetchTabs(userId);
  useInboxRealtimeSync(userId);
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="notifications" />
      <Stack.Screen name="profile" />
      <Stack.Screen name="blocked-users" />
      <Stack.Screen name="profiles/[userId]" />
      <Stack.Screen name="thoughts/[thoughtId]" />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <SessionProvider>
          <LocaleProvider>
            <RootNavigator />
          </LocaleProvider>
        </SessionProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
