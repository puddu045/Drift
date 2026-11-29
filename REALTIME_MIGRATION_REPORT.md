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

## 3. What's implemented

### Events

All emitted from `api/src/realtime/realtime-events.ts`'s `REALTIME_EVENTS` contract (mirrored by hand in `mobile/src/features/realtime/events.ts`):

| Event | Emitted from | Consumed by |
|---|---|---|
| `message.created` | `MessagesService.sendMessage` (after the DB write commits) | `ChatScreen` — optimistic entry reconciled via the echoed `clientId`, or a brand-new incoming row appended |
| `message.delivered` | same, only if the recipient has a live socket at send time | `ChatScreen` — bumps status to "Delivered" |
| `message.read` | `MessagesService.markRead` | `ChatScreen` — bumps the sender's own messages to "Read" |
| `typing.started` / `typing.stopped` | `RealtimeGateway.typing` (throttled 20/10s via the existing global `ThrottlerGuard`) | `ChatScreen` — "X is typing…", with a 5s expiry safety net if `typing.stopped` is ever dropped |
| `connection.request.created` | `ConnectionsService.sendRequest` | `preload.ts`'s inbox cache — prepends to `requests`, resolves the sender's profile async |
| `connection.request.accepted` | `ConnectionsService.acceptRequest` (to both sides) | `preload.ts` — removes the request, adds the new Chats entry |
| `connection.request.declined` | `ConnectionsService.declineRequest` | none — see "Deferred" below |
| `connection.request.cancelled` | `ConnectionsService.withdrawRequest` | `preload.ts` — removes from the recipient's incoming list |
| `connection.removed` | `ConnectionsService.removeConnection` | `preload.ts` — removes the Chats entry |
| `notification.created` | `NotificationsService.create` (every notification type) | `preload.ts` (badges, `message` type only) and `NotificationsScreen` (targeted refetch for tray types) |

### Mobile real-time plumbing

One Socket.IO connection for the whole app (`mobile/src/features/realtime/socket.ts`), connected once a session exists and disconnected on sign-out (`useRealtimeConnection`, called once from `RootNavigator`). Event subscriptions are order-independent (a screen can subscribe before the socket itself connects) and a reconnect automatically re-joins every conversation room a screen is still interested in, plus triggers a REST catch-up fetch (`onReconnect`) in `ChatScreen` and the inbox sync — see "Reconnection & recovery" below.

### Chat (`ChatScreen.tsx`)

Optimistic send with a client-generated id (`clientId`, threaded through the REST `sendMessage` call and echoed back unpersisted in `message.created`), immediate input clearing, per-message status (Sending → Sent → Delivered → Read, or Failed with tap-to-retry), live receive without refocusing, and a throttled/expiring typing indicator. The existing focus-triggered REST fetch and `markRead` call stay in place as the historical-load and manual-refresh fallback — not removed (see "What's retained," below).

### Connections, requests, and badges

`preload.ts` patches its cached inbox directly from the events above instead of waiting for the next `preloadInbox()` — the Connections screen, its Requests count, and the Chats tab badge all update live regardless of which screen is open.

### Reconnection & recovery

- Exponential backoff with jitter is socket.io-client's own default (`reconnectionDelay`/`reconnectionDelayMax`/`randomizationFactor`) — not custom-configured, and not disabled anywhere.
- The `auth` option is a callback re-evaluated on every (re)connection attempt, so a refreshed (or newly-expired) Supabase token is always picked up without the app doing anything extra; `supabase.auth`'s own `autoRefreshToken` keeps the token itself current.
- The server disconnects a socket exactly when its JWT's `exp` passes (a per-connection timer in `handleConnection`), so a stale session can't linger.
- Socket.IO doesn't remember room membership across a reconnect (a new socket.id starts in no rooms) — confirmed with an e2e test (`realtime.e2e-spec.ts`, "doesn't carry room membership over a reconnect…"). `socket.ts` tracks "desired" rooms and replays `conversation.join` for each on every reconnect; `ChatScreen` and the inbox sync additionally do a REST catch-up fetch, since the database — not the socket — is the authoritative source of truth for anything missed during the gap.

### What's retained (per the spec's own instruction)

No REST endpoint was removed and no existing polling/focus-refetch was deleted. `useFocusEffect` fetches in `ChatScreen` and `ConnectionsScreen`, and the mount-only fetch in `NotificationsScreen`, all still run — they're now the initial-load / manual-refresh / missed-event-recovery fallback, not the only way data ever updates. This was a deliberate, spec-mandated choice ("remove redundant polling only after verifying replacements work" / "do not remove existing REST endpoints") — removing them is explicitly left for a later, separately-approved pass once the real-time path has been exercised in production.

### Security

- Every socket authenticates via the same `WsAuthenticator`/`SupabaseAuthProvider` REST already uses — no parallel auth code.
- Every room join re-checks membership (`assertParticipant` in the gateway, mirroring `MessagesService.requireActiveParticipant`) — a socket only ever receives events for conversations it's an active participant of.
- Every inbound socket message (`conversation.join`, `conversation.leave`, `typing`) is Zod-validated (`realtime.schemas.ts`) the same way REST bodies are.
- The existing global `ThrottlerGuard` applies to gateway message handlers (confirmed against NestJS's own realtime-chat tutorial), with a tighter explicit limit on `typing`.
- Blocking (`BlocksService.isBlockedEitherWay`) and feature-flag gating (`messaging_disabled`, `connections_disabled`) are enforced on every send/request exactly as before — the socket layer adds no new way to bypass them, since messages/requests are still written via REST and only broadcast after that write commits.
- No token, credential, or message content appears in any log line the gateway/services add (checked by reading every new `Logger.debug` call).
- CORS origin for the gateway reuses the exact same `corsOrigins()` used by REST — one source of truth, not a second policy to keep in sync.
- The gateway runs on the same HTTPS-terminated Render service as REST, so it's `wss://` in production with no separate TLS config.

**Known, deliberate gaps** (see "Deferred" below for the reasoning): no event forces an existing socket closed when an account is blocked/restricted/suspended mid-session — REST calls already re-check that state on every mutating action, so the practical exposure is a live socket continuing to *receive* room broadcasts for a short window, not being able to bypass any permission check. Handshake-level connection-flood protection (many new connections per second, as opposed to many messages per second on an open one) is an infrastructure-layer concern, not addressed in application code.

### Modified/added files

Backend: `api/src/realtime/*` (new — gateway, module, presence service, event contract, Zod schemas, unit + e2e tests), `api/src/messages/{messages.service,messages.controller,messages.schemas}.ts`, `api/src/notifications/notifications.service.ts` (+ its spec), `api/src/connections/connections.service.ts`, `api/src/app.module.ts`, `api/prisma/schema.prisma` + migration `20261129002447_add_message_read_at`, `api/package.json` (`@nestjs/websockets`, `@nestjs/platform-socket.io`, `socket.io`, dev-dep `socket.io-client`).

Mobile: `mobile/src/features/realtime/*` (new — socket client, event contract, connection hook), `mobile/src/lib/clientId.ts` (new), `mobile/src/lib/api.ts` (export `API_URL`), `mobile/src/app/_layout.tsx`, `mobile/src/features/messages/{ChatScreen,api}.tsx`, `mobile/src/features/connections/preload.ts`, `mobile/src/features/notifications/NotificationsScreen.tsx`, `mobile/package.json` (`socket.io-client`).

### Test results

- API unit tests: **186 passed**, 0 failed (`npm test`).
- API e2e tests: **41 passed**, 0 failed (`npm run test:e2e`) — covers connection auth accept/reject, conversation-room membership enforcement, message create/deliver/read broadcasts (including the `clientId` echo and the sender-included-for-multi-device behavior), typing relay and its membership check, the full connection-request lifecycle (created/accepted/declined/cancelled/removed), and the reconnect-must-rejoin contract.
- `tsc --noEmit` and lint (`oxlint` on the API, `expo lint` on mobile): clean on both — mobile shows the same 3 pre-existing `react-hooks/exhaustive-deps` warnings that predate this migration, nothing new.
- No manual device/multi-account testing has been done (this is a cloud, headless environment with no simulator/device attached) — functional verification is e2e-test-based only. Section 14's full manual test matrix (two physical devices, backgrounding, airplane mode, push delivery, etc.) still needs doing before this ships, and is explicitly listed under "Deferred."

### Latency (measured, with an important caveat)

Measured locally (loopback, same machine, test harness — **not** a real mobile network or the actual Render deployment, since nothing has been deployed) over 20 sent messages: REST send → recipient's `message.created` averaged **13.2ms** (max 21ms); REST send → sender's `message.delivered` averaged **13.3ms** (max 21ms). This is a measurement of the real-time path's own processing overhead (DB write, room broadcast, socket round-trip) — it confirms that overhead is small (comfortably inside the spec's <500ms target for that component), but it is **not** a before/after measurement of real user-perceived latency, because:

- **"Before" has no comparable number.** Section 1's audit found no polling at all — the old latency for "does a message I didn't send appear" was however long until the user manually left and reopened the chat, i.e. unbounded, not a fixed interval.
- **"After," in real use, also includes actual mobile network RTT and Render's free-plan cold start after ~15 minutes idle** — neither is reproducible on localhost. A real before/after comparison needs a staging deployment exercised from real devices, which hasn't happened (no deployment has been made — see "Do not deploy to production without approval").

### Request volume

Not yet measured against a real client session (needs the mobile app actually running against a deployed backend). Qualitatively: every event in the table above replaces what was previously an `N`-times-larger number of polling-shaped requests only in the sense that those screens now get pushed updates instead of needing to be reopened — but since the audit found zero actual interval-based polling, there is no "requests per minute" baseline to subtract from; the honest framing is "screens that previously updated 0 times while open now update live," not "X fewer requests/minute."

## 4. Deferred / remaining limitations

Named plainly, as the spec asks, rather than silently left out:

- **`thought.reaction.updated` / `thought.reply.created` / `thought.removed`** — Universe/My Thoughts/My Interactions still only refresh on focus. Not touched this pass.
- **`user.restricted` / `account.suspended` / `feature.status.updated`** — no admin-driven state change pushes live to an affected user's open session; REST still re-checks this state on every mutating call, so nothing is bypassable, but a restricted/suspended user's existing socket isn't force-disconnected and won't see a live banner.
- **`user.blocked`** — deliberately not implemented. Proactively telling someone in real time "you've just been blocked" is a product/safety judgment call (harassment-escalation risk) beyond a pure engineering decision, not an oversight. The existing REST-level `isBlockedEitherWay` check already enforces blocking on the next send attempt regardless.
- **`connection.request.declined`** has no mobile UI consumer — the app caches no state for a request's own sender (only the recipient's incoming list is cached), so there's nothing to patch live. Nothing is broken; there's just no "your request was declined" UI anywhere today, with or without this migration.
- **Presence/online-status UI** — the backend tracks live connections (`PresenceService`) to suppress redundant pushes and gate `message.delivered`, but no user-facing "online"/"last seen" indicator was built.
- **Persistent offline outgoing-message queue** — a failed send can be retried by hand (tap-to-retry), but nothing is persisted across an app restart; a message typed while fully offline and never retried before the app closes is lost from the UI (though never sent, so nothing is silently lost server-side).
- **Server-side send idempotency** — `clientId` is used for client-side dedup/reconciliation only; it isn't persisted or uniqueness-checked server-side, so a genuine double-submit of the same REST call (not just a duplicate socket broadcast, which is already deduped) could in principle create two messages. Adding real idempotency would mean persisting `clientId` with a unique constraint — a schema change not made in this pass, to avoid an unrequested backend change; flagged here rather than silently risked.
- **Handshake-level connection-flood protection** — rate limiting covers messages on an established connection, not the rate of new connection attempts; that's an infrastructure/proxy-layer concern.
- **No manual multi-device/physical-network test pass** (section 14 of the spec) — this environment has no device/simulator attached. Everything above is verified by automated e2e tests against a real listening server and a real `socket.io-client`, not by hand on two phones.
- **Not deployed** — per "do not deploy to production without approval," nothing in this report reflects production behavior; latency/request-volume numbers are from local test-harness measurements only, explicitly caveated above.

## 5. Hosting requirements & infra cost

No new infrastructure. The existing Render web service (`render.yaml`) already supports WebSocket connections per Render's own current docs — no plan change, no new service, no Redis (single instance, so Socket.IO's default in-memory adapter is sufficient — Redis is only needed to broadcast across multiple instances, which this deployment doesn't have). No new paid service was added (`@nestjs/websockets` + `socket.io` are OSS, not Firebase/Pusher/Ably, per the spec's own constraint). The one real operational caveat, already true before this migration: the free plan's ~15-minute idle spin-down drops open sockets and cold-starts the next connection — reconnection logic handles this (backoff + rejoin + REST catch-up), but it means a "warm, always-connected" experience isn't guaranteed on this plan.

## 6. Deployment instructions

Nothing beyond the project's existing deploy flow (`DEPLOY.md`) — this migration adds no new environment variables, no new service, no new migration-deploy step beyond the one already-automatic `prisma migrate deploy` Render runs on every deploy (which will apply `20261129002447_add_message_read_at`). The mobile app needs `npm install` after pulling (new deps: `socket.io-client`), then a rebuild — no new `EXPO_PUBLIC_*` variable is required since the socket client reuses the existing `EXPO_PUBLIC_API_URL`. **Not deployed to production** — this is implementation + local/e2e verification only, per "do not deploy to production without approval."
