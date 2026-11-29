import { useEffect } from 'react';

import { connectSocket, disconnectSocket } from './socket';

/** Owns the single app-wide socket's lifecycle — called once from
 * RootNavigator, the same way usePushRegistration is. Connects once a
 * session exists, disconnects (and clears every listener) on sign-out. */
export function useRealtimeConnection(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    connectSocket();
    return () => {
      disconnectSocket();
    };
  }, [enabled]);
}
