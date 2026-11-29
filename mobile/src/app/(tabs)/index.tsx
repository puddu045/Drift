import { useCallback } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { UniverseScreen } from '@/features/universe/UniverseScreen';

export default function UniverseTab() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const router = useRouter();
  const personal = mode === 'mine' || mode === 'interactions';
  useFocusEffect(useCallback(() => {
    if (personal) {
      router.setParams({ mode: undefined });
      router.replace({ pathname: '/(tabs)/my-space', params: { mode } });
    }
  }, [personal, mode, router]));
  if (personal) return null;
  return <UniverseScreen />;
}
