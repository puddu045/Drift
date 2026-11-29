# Real-Time Migration Report

Tracks the migration of Unwritten (Drift) from HTTP-polling-shaped UI refresh to a WebSocket-based real-time architecture. This file is updated as each phase lands — treat anything not explicitly marked done below as not yet implemented.

## 1. Audit — before this migration

**Headline finding: there was no periodic polling (`setInterval`) anywhere in the app.** The actual problem, confirmed by reading every screen, is **mount/focus-triggered fetching with no live push** — every screen's data is only as fresh as the last time it (re)gained navigation focus or the user took an action that forced a refetch. "Why do I have to leave and reopen the screen" is the literal, accurate description of the bug, not a figure of speech.

### Mobile screens

| Screen | File(s) | Trigger | Requests | Live update while open? |
|---|---|---|---|---|
| Chat | `mobile/src/features/messages/ChatScreen.tsx` | `useFocusEffect` | `GET /conversations/:id/messages`, `PATCH .../messages/read` | No — a message the other person sends while you're looking at the open chat never appears until you leave and refocus. No delivery/read-receipt UI exists (`Message` has no status field). Sending calls `sendMessage` then a full list re-fetch — no optimistic render, no client-generated id, no dedup. |
| Chats list / conversation previews | `ConnectionsScreen.tsx` via `features/connections/preload.ts` | `useFocusEffect` → `preloadInbox(userId)` | `GET /conversations`, `GET /notifications`, `GET /connections`, `GET /connection-requests/incoming`, N× `GET /profiles/:id` | No |
| Connections (incoming/outgoing requests) | `ConnectionsScreen.tsx` | same `preloadInbox` | same as above | **No — the recipient only learns of a new/accepted/declined request on their own next focus or preload.** This is the main cause of "reopen Connections to see a new request." |
| Notifications tray | `NotificationsScreen.tsx` | mount-only `useEffect` | `GET /notifications` | No |
| Bell badge | `components/TopRightBar.tsx` | `useFocusEffect`, independently of the tray screen | `GET /notifications` (duplicate fetch) | No |
| Tab bar unread-message badge | `(tabs)/_layout.tsx` via `useSyncExternalStore(subscribeInbox, ...)` | reactive to whichever of the 3 `preloadInbox` call sites last completed | none of its own | No — purely a read of the shared inbox cache |
| Universe (World/Mine/Interactions) | `UniverseScreen.tsx` | `useFocusEffect` ×3 | `GET /thoughts`, `GET /thoughts/mine`, `GET /thoughts/interactions` | No |
| Destiny | `DestinyScreen.tsx` | mount-only | `preloadDestiny` → `GET /thoughts/destiny`-equivalent | No (effectively once per session) |
| My Space / Profile | `ProfileScreen.tsx` | mount-only | `GET /profiles/me` | No |

No `AppState` listener re-triggers any data fetch on app foreground (the only `AppState` listener, in `lib/supabase.ts`, just pauses/resumes Supabase's own auth-token refresh timer).

**No existing WebSocket/socket.io/EventSource code anywhere** — confirmed by exhaustive grep across `mobile/src` and `api/src`, and absent from both `package.json` files.

### Backend

REST endpoints retained as-is by this migration (full inventory): see `api/src/messages/messages.controller.ts`, `connections.controller.ts`, `notifications.controller.ts`, `thoughts.controller.ts` — every route listed there continues to serve initial load, history/pagination, search, and manual refresh, per the spec's own instruction not to remove them.

Existing push flow (`api/src/notifications/notifications.service.ts`, built earlier this session): `create()` always writes a `Notification` row, then unconditionally calls `sendPushBestEffort` — there has never been a concept of "is this user currently connected" to suppress a redundant push. This migration adds that concept (an in-memory connected-user registry on the gateway) without touching the push fallback itself.

No session/connection-tracking table exists (`DeviceToken` is push-token registration only). No sequence/version column exists on any real-time-relevant model — only `createdAt` timestamps. `Message` has no per-message `readAt` (read state today lives only on `Notification.readAt`, scoped per-conversation). Rate limiting (`RateLimitModule`'s global `ThrottlerGuard`) and blocking (`BlocksService.isBlockedEitherWay`) both already exist and are reused rather than rebuilt (see Security below).

### Infrastructure

- **NestJS version**: `@nestjs/core` `^12.0.1` — current-generation, directly compatible with `@nestjs/platform-socket.io`.
- **Hosting**: Render web service (`render.yaml`, `type: web`, `plan: free`), single instance, no autoscaling configured. Render's web services [officially support WebSocket connections](https://render.com/docs/web-services) — confirmed via their current docs, not assumed. **Caveat**: the free plan spins the service down after ~15 minutes of inactivity, which drops every open socket; the next connection attempt cold-starts the service. This is a real, pre-existing limitation (same one `DEPLOY.md` already documents for HTTP) — reconnection logic must handle it gracefully, and the performance targets in section 12 of the spec assume a *warm* backend, which won't always be true on this plan.
- **Scaling**: single instance → no Redis adapter needed (Socket.IO's default in-memory adapter is sufficient; Redis is only required for broadcasting across multiple instances, per NestJS's own docs). Not adding it, per the spec's own instruction.

---

## 2. New architecture (design)

One centralized Socket.IO gateway (`api/src/realtime/realtime.gateway.ts`), not per-feature gateways — satisfies "do not create separate WebSocket connections for individual screens."

**Auth**: reuses `@nestjs/authentication`'s built-in `WsAuthenticator`, which runs the *same* registered credential providers as the REST guard — i.e. the existing `SupabaseAuthProvider` — with zero new auth code. The handshake is authenticated in `handleConnection()`; every subsequent message is re-authenticated by the same global guard Nest already applies to gateways (confirmed against current NestJS docs, not assumed), so a revoked/expired session stops working mid-connection without a custom mechanism. A timer disconnects the socket exactly when its access token's `exp` passes, matching the official pattern.

**Rooms**: every authenticated socket joins `user:<userId>` on connect (the "secure user-specific room"). A socket additionally joins `conversation:<conversationId>` only after `conversation.join` passes the same membership check `MessagesService` already enforces (`requireActiveParticipant`) — so only active participants ever receive a conversation's events, mirroring REST authorization exactly rather than re-implementing it.

**Rate limiting**: the existing global `ThrottlerGuard` (already registered via `RateLimitModule`) applies to gateway message handlers the same way it applies to HTTP routes, per current NestJS docs — `@Throttle()` on individual `@SubscribeMessage()` handlers, no parallel mechanism needed.

**Delivery guarantee**: every event is emitted only *after* its triggering write has committed (e.g. `message.created` is broadcast only once `MessagesService.sendMessage` has persisted the row) — mirrors the "store first, broadcast second" rule from NestJS's own realtime-chat guidance, and satisfies "emit events only after successful database transactions."

**Missed-event recovery**: reuses the existing `createdAt`+`id` cursor pattern already used by `AdminReportsService.list()`, rather than adding a new sequence column — `GET /conversations/:id/messages?cursor=` already supports exactly this for messages.

---

## 3. What's implemented so far

*(Updated per phase — see commit history on `claude/gracious-goodall-uxu978` for exact diffs.)*

## 4. What's deferred

*(To be filled in once the first implementation phase is complete, naming exactly what from the 20+ requested real-time event types shipped in this pass vs. what's flagged for a follow-up.)*
