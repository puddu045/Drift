# Security & User Safety Implementation Tracker

Tracks the 21-section "Complete Admin Portal, Security and User Safety Audit" spec against what's actually in the Drift/Unwritten codebase. Every row below was produced by reading the real code (controllers, services, Prisma schema, mobile/admin frontend) — not inferred from a table or endpoint existing. Four independent read-only passes covered sections 2–18; this file consolidates their findings.

Status values: **IMPLEMENTED** (verified end-to-end) · **PARTIAL** (exists but incomplete) · **MISSING** (no trace) · **VULNERABLE** (exists, has a real weakness) · **N/A** (doesn't apply to this app's architecture).

Priority follows the spec's own P0/P1/P2 definition: P0 = critical vulnerabilities + mandatory pre-launch safety controls; P1 = important moderation/monitoring/privacy/ops controls; P2 = advanced analytics/automation/scale.

**Headline numbers** (counting each distinct spec bullet as one requirement, ~220 total across sections 2–18): originally **~50 implemented, ~30 partial, ~132 missing, 3 real vulnerabilities found**. Since then: all 3 vulnerabilities fixed, plus 5-tier RBAC, Destiny's status gap, 18+ age gating (fully end-to-end), the age-investigation queue, anonymized account deletion, and feature-flag wiring (11 real gates + maintenance mode). Full breakdown below; rows updated since the initial pass are marked **FIXED**.

---

## Section 2 — User management

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Search/filter by username | — | IMPLEMENTED | `admin-users.service.ts` `list()` |
| Search/filter by email | P1 | MISSING | No email field anywhere — Supabase Auth owns email, nothing mirrored into this DB |
| Search/filter by account ID | — | IMPLEMENTED | `GET /admin/users/:userId` |
| Search/filter by status | P1 | MISSING | `listUsersQuerySchema` has no `status` param |
| Profile + account activity history | P1 | PARTIAL | Returns profile + bare counts, no timeline |
| Email verification status | P1 | MISSING | No field |
| Age verification/eligibility | P0 | **FIXED** | `UserProfile.dateOfBirth` exists, is enforced (18+) server-side, and mobile onboarding now collects it as a required setup field — see §13. |
| Login history / suspicious login detection | P1 | MISSING | No session/login model; login is 100% client-side Supabase |
| Active session mgmt / remote revocation | P1 | MISSING | Stateless JWT, no session table (accepted-by-design per SECURITY_AUDIT.md, but means this specific control can't exist without an architecture change) |
| Report/violation history per user | P1 | PARTIAL | Bare `reportsAgainst` count only, no itemized list |
| Temporary suspension / permanent ban | P0 | PARTIAL | `setStatus()` works, audit-logged — but "temporary" has no expiry field; it's indefinite until a human reverts it |
| Per-capability restrictions (post/reply/message/connect) | P1 | MISSING | Only one global status exists |
| Reinstatement / restriction removal | — | IMPLEMENTED | Same `setStatus()` back to `active` |
| Ban evasion / duplicate account detection | P1 | MISSING | No trace anywhere |
| Internal investigation notes | P1 | PARTIAL | `ModerationAction.notes` only attaches at report resolution, no freeform per-user note |
| User appeals / resolution | P1 | MISSING | No model, no endpoint |
| Account deletion / data export | P0 | **FIXED (deletion only)** | Per decision: anonymize, not hard-delete. `DELETE /profiles/me` now exists — scrubs profile PII, blocks future sign-in, no service-role key needed. Data *export* is still MISSING. |

## Section 3 — Thought and content moderation

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Admin view/search/filter thoughts | P1 | MISSING | No standalone thought browser; reports only surface thoughts attached to a report |
| Remove thought | — | IMPLEMENTED | `admin-reports.service.ts` `resolve()`, soft-delete via `deletedAt` |
| Quarantine / restore / restrict thought | P1 | MISSING | No quarantine state exists; no restore/un-delete path at all |
| Exclude removed/quarantined content from Universe/Destiny | P0 | PARTIAL | `deletedAt` is filtered in Destiny's query (confirmed by §6 pass); not independently re-verified for the Universe feed in this pass |
| View original vs. translated (admin side) | P2 | MISSING | Translation is user-facing only |
| Automated pre-publication moderation | P0 | MISSING | `ThoughtsService.create()` writes submitted text straight to the DB — zero content-safety check of any kind |
| Manual moderation queue | P1 | PARTIAL | Reports list functions as a reactive queue; nothing pre-emptively flags content since nothing flags automatically |
| Configurable moderation rules/thresholds | P1 | MISSING | No config/rules model |
| Prohibited words / suspicious domain lists | P1 | MISSING | No such list/model |
| Moderation history + decision reasons | — | IMPLEMENTED | `ModerationAction` rows, written transactionally |
| Detection of hate speech / harassment / CSAM & grooming / threats / self-harm / scams / spam / malicious links / PII exposure / other illegal content | P0 | MISSING | No content-classification service exists anywhere in the codebase — this is a from-scratch build. **CSAM/grooming detection specifically needs a specialized third-party provider (e.g. Thorn, Google CSAI Match) — paid, needs a legal agreement, explicitly requires your approval before adding per the spec's own rule 19.** |

## Section 4 — Reports and investigation centre

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Report thoughts/replies/profiles/messages | — | IMPLEMENTED | `ThoughtsService.report()` handles all four target types |
| Report connection requests | P1 | MISSING | Not in `ReportTargetType` enum |
| Report inappropriate behaviour / suspected underage / fake accounts | P1 | PARTIAL | Free-text `reason` only, no structured category or dedicated workflow |
| Unique report reference numbers | P1 | PARTIAL | Every report has a UUID, but it's never surfaced as a user-facing reference number |
| Automatic severity classification + priority tiers | P1 | MISSING | No severity field at all |
| Pending/investigating/resolved/dismissed statuses | P1 | PARTIAL | Enum has `open/reviewing/resolved/dismissed`, but nothing ever transitions a report into `reviewing` |
| Moderator assignment | P1 | **FIXED** | `Report.assignedAdminId` + `PATCH /admin/reports/:reportId/assign`; surfaced as ticket assignment on the admin portal's new Support page |
| Secure evidence collection | P1 | MISSING | No evidence/attachment model |
| Investigation notes (ongoing, not just at resolution) | P1 | PARTIAL | Only exists at resolution time |
| Related report history (same user/target) | P1 | MISSING | No grouping query exists |
| Warnings/restrictions/suspensions/bans from a report | — | IMPLEMENTED | `STATUS_BY_ACTION` map in `admin-reports.service.ts` |
| Reporter confidentiality | — | IMPLEMENTED | Reporter identity never surfaced to the reported user |
| User notifications of decisions | P1 | MISSING | No notification type exists for report outcomes |
| Appeals | P1 | MISSING | No model/endpoint |
| Critical incident alerts | P0 | MISSING | Nothing pages/alerts anyone on report creation |
| Resolution metrics / response times | P2 | MISSING | No aggregation endpoint |
| Child-safety/illegal-content escalation workflow + lawful evidence preservation | P0 | MISSING | **Genuine product/legal decision needed** — who is the real escalation contact, what does "lawful evidence preservation" mean operationally for this app |

## Section 5 — Private messaging and connection safety

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Mutual consent before messaging | — | IMPLEMENTED | `connections.service.ts` accept/decline flow |
| Blocking/muting | — | IMPLEMENTED | `blocks.service.ts`, `mutes.service.ts` |
| Connection removal | — | IMPLEMENTED | `removeConnection()`; `messages.service.ts` checks `removedAt` |
| Individual message reporting | — | IMPLEMENTED | Wired through `admin-reports` |
| Unwanted message prevention | — | IMPLEMENTED | Blocked-either-way check in `sendMessage` |
| Message/connection-request rate limiting | P1 | PARTIAL | Connection requests throttled; **`sendMessage` has no throttle at all** |
| Spam/scam/phishing + malicious URL detection | P1 | MISSING | No link-scanning or domain blocklist anywhere |
| Messaging restrictions for abusive accounts | P1 | MISSING | Only account-wide status, no per-capability flag |
| Age-related interaction restrictions | P0 | MISSING | No age data exists (§13) |
| Secure retention of reported message evidence | P1 | PARTIAL | Report row survives message deletion (`SetNull`), but the message `text` itself is gone — no snapshot |
| Blocked accounts can't communicate | — | IMPLEMENTED | Same blocked-either-way gate |
| **Admins must not have unrestricted access to private conversations** | **P0** | **FIXED THIS PASS (was VULNERABLE)** | `admin-reports.service.ts` `list()` previously returned full `message.text`+`senderId` to any admin with zero extra permission, no reason, no audit entry. Fixed: `list()` no longer includes message content; a new `getMessageEvidence()` (reason required, min 10 chars) returns it and writes an `AuditLog` entry (`report.message_evidence_viewed`) on every access. Admin portal's Reports page now gates message content behind a "View message (logged)" control with a mandatory reason field. See `api/src/admin/admin-reports.service.ts`, `admin-reports.controller.ts`, `admin.schemas.ts`, `admin/src/app/reports/page.tsx`, `admin/src/lib/admin-api.ts`. |

## Section 6 — Destiny safety

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Excludes own thoughts, muted/blocked authors, previously-seen thoughts | — | IMPLEMENTED | `destiny.service.ts` `getToday()` |
| Excludes banned/suspended/ineligible accounts | P0 | **FIXED** | `destiny.service.ts` now filters `author: { status: 'active' }` |
| Excludes removed/quarantined thoughts | P1 | PARTIAL | `deletedAt` covers "removed"; no quarantine concept exists |
| Excludes thoughts "marked as not discoverable" | P1 | MISSING | No such flag distinct from `isPublic` |
| Admin controls for Destiny eligibility/rate limits/safety rules | P1 | MISSING | Nothing reads a `FeatureFlag` or config anywhere in this service |
| Protection against automated discovery abuse / mass replies | P1 | PARTIAL | One-assignment-per-day constraint incidentally limits velocity; no explicit abuse-rate-limit |

## Section 7 — Anonymous posting and privacy

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| API responses don't leak `authorId` | — | IMPLEMENTED | `thoughts.service.ts` gates on `showIdentityOnContent` (fixed in the earlier SECURITY_AUDIT.md pass) |
| Translation responses | — | IMPLEMENTED | Select only text-scoped fields |
| Search results / profile links / public metadata | — | IMPLEMENTED | Same gate reused everywhere |
| Image URLs | — | N/A | Thoughts are text-only |
| WebSocket events | — | N/A | No WebSocket usage anywhere in this app |
| **Notifications** | **P0** | **FIXED THIS PASS (was VULNERABLE)** | Push `data` payload previously spread the raw internal payload — including the real `actorId` UUID — into every push unconditionally, even when the push's title correctly showed "Someone." Anyone with that id could deanonymize the "anonymous" actor via the existing profile-lookup endpoint. Fixed: `notifications.service.ts` now builds a separate, minimal `pushNavigationData()` containing only opaque content ids (`thoughtId`/`conversationId`) the client might navigate on — never an actor/sender id. Covered by new `notifications.service.spec.ts`. |
| Accountability via restricted internal reference; reveal requires permission+reason+audit | P1 | PARTIAL | Reports/moderation internally always reference the real user id (never truly anonymous to the backend), but there's no dedicated admin workflow gate requiring a reason/audit specifically to reveal an anonymous author's identity during investigation — same shape of gap just fixed for message evidence above, not yet applied here |

## Section 8 — Automated moderation pipeline

| Requirement | Priority | Status |
|---|---|---|
| Text safety analysis, spam detection, malicious link detection, duplicate content detection, suspicious account behaviour, profile name/bio moderation, profile picture moderation, configurable actions (allow/flag/quarantine/reject/warn/restrict/escalate), confidence scores, stats, false-positive/override handling, fail-safe on service failure | P0 | **MISSING — entirely.** No moderation module/directory exists in `api/src` at all; `Thought.create()` persists submitted text with zero pre-publish check. This is a full feature build, not a patch, and section 3's CSAM-detection note applies here too for any vendor-backed checks. |

## Section 9 — Application and API security (OWASP)

Mostly already covered by the existing `SECURITY_AUDIT.md` pass; carried forward rather than re-derived.

| Requirement | Priority | Status |
|---|---|---|
| SQL/NoSQL injection, XSS, CSRF, broken auth/JWT, function-level authz, mass assignment, SSRF, command injection/path traversal, CORS, security headers, hardcoded secrets, insecure mobile storage | — | IMPLEMENTED (safe) — all verified in the prior audit pass |
| BOLA/IDOR | — | PARTIAL | Fixed for thoughts/profiles/reactions/replies; blocked-bypass parity across every endpoint not re-verified this pass |
| Insecure/malicious file uploads | P1 | MISSING (unreviewable) | Uploads go mobile→Supabase Storage directly, bypassing this API entirely |
| Weak password handling / brute-force / credential stuffing | P1 | MISSING (out of repo's reach) | Login is client-side `supabase.auth.signInWithPassword`; no backend login endpoint exists to harden |
| Account enumeration | — | NOT INDEPENDENTLY VERIFIABLE | Same reason |
| Insecure session mgmt / refresh token reuse | P1 | PARTIAL | Stateless JWT, no revocation list (accepted by design); refresh-reuse detection is entirely Supabase's responsibility |
| Unrestricted resource consumption | — | IMPLEMENTED | Global + per-route throttles |
| Insecure WebSocket auth | — | N/A | No WebSocket usage anywhere |
| Vulnerable dependencies | P2 | PARTIAL | Known advisories are build/CLI-only, not reachable from the running server |
| Excessive API response data | P1 | PARTIAL | One instance fixed; no systematic per-endpoint review performed |
| Race conditions / replay attacks | P1 | PARTIAL | One instance fixed (translation quota); no broader idempotency-key review performed |

## Section 10 — Security monitoring dashboard

| Requirement | Priority | Status |
|---|---|---|
| Failed logins, suspicious logins, blocked requests, rate-limited requests, account-takeover indicators, registration spikes, suspicious API usage/bot activity, repeated auth failures, security incidents, dependency vulnerabilities surfaced in-app, exposed secrets surfaced in-app | P0/P1 | **MISSING, almost entirely.** No authentication-event visibility exists at all because login is 100% client-side Supabase. Closing this needs either a Supabase webhook/audit integration or moving login through this backend — an architecture decision, not a small fix. |
| Unauthorized access attempts | P1 | PARTIAL | `AuditLog` only records successful admin actions, not rejected/403 attempts by anyone |
| Suspicious admin activity | P1 | PARTIAL | Raw audit log exists and could be queried for this; no anomaly detection exists |
| Filtering by date/severity/event type | P1 | N/A today | No events to filter yet |
| Session revoke / account restrict / IP restrict from this dashboard | P1 | MISSING | `setStatus` exists; no session-revoke or IP-restriction endpoint anywhere |

## Section 11 — Admin authentication and access control

| Requirement | Priority | Status |
|---|---|---|
| RBAC with configurable permissions / 5 suggested roles | **P0** | **FIXED** — built all 5 tiers (Super Admin/Moderator/Support/Security Admin/Read-only Admin), sourced from a new `app_metadata.adminRole` Supabase claim, each admin controller route now checking a named ability instead of one blanket check. Backward compatible (no claim set defaults to Super Admin). |
| Mandatory MFA for admins | — | IMPLEMENTED (with a live opt-out) | `aal2` required unless `REQUIRE_ADMIN_MFA=false` env override |
| Individual admin credentials | — | IMPLEMENTED | Per-user Supabase identity |
| Secure admin session management | P1 | PARTIAL | Standard Supabase JWT session, nothing admin-specific |
| Configurable session timeout | P1 | MISSING | No session-timeout logic anywhere |
| Reauthentication before sensitive actions | P0 | MISSING | No step-up/reauth challenge before ban/delete/evidence-access actions |
| Brute-force protection on admin login | — | PARTIAL | Supabase-side, not this repo's reach |
| Restricted admin API endpoints | — | IMPLEMENTED | All 5 admin controllers gated |
| Least-privilege access | P0 | **FIXED** | 5-tier RBAC now enforces this per-route |
| Separate permissions for sensitive data / message evidence | P0 | **FIXED** | Message evidence requires a reason + is audited, AND is now restricted to the Super Admin / Security Administrator tiers only |
| Multi-admin approval for high-risk actions | P1 | MISSING | No dual-control workflow anywhere |
| Protection against self-granted privileges | — | IMPLEMENTED | `role` is server-only-writable via Supabase `app_metadata` |

## Section 12 — Audit logging

| Requirement | Priority | Status |
|---|---|---|
| Admin login/logout, failed logins, sensitive searches logged | P1 | MISSING | Auth is 100% client-side, invisible to this backend |
| Suspensions/bans logged | — | IMPLEMENTED | `user.status_changed` with before/after |
| Thought removal/restoration logged | P1 | PARTIAL | Removal via report resolution is logged; there's no restore path to log in the first place |
| Report resolution logged | — | IMPLEMENTED | |
| **Private message evidence access logged** | **P0** | **FIXED THIS PASS** | New `report.message_evidence_viewed` audit entry on every access |
| Anonymous identity access logged | P0 | MISSING | No dedicated reveal-identity endpoint/workflow exists yet (§7) |
| Permission changes logged | P1 | **FIXED** | Every Admin Roles action (create/grant/change/revoke) writes an `admin_role.*` audit entry |
| Configuration changes logged | — | IMPLEMENTED | Feature-flag changes audited |
| Data exports/deletions logged | — | N/A today | Feature doesn't exist yet |
| Admin id/timestamp/action/target/reason/case-ref/before-after | P1 | PARTIAL | Captures actor/action/target/timestamp/metadata; no dedicated `reason` or `caseReference` field, and nothing enforces a reason on sensitive actions like `setStatus` |
| Tamper-resistant | P1 | MISSING | Plain Prisma rows, no append-only/hash-chain enforcement |
| Searchable | P1 | PARTIAL | Cursor pagination only; no filter by actor/action/target/date |
| Retention policy | P2 | MISSING | No TTL/archival logic |
| Never logs passwords/tokens | — | IMPLEMENTED (safe) | |

## Section 13 — Age verification and child safety

| Requirement | Priority | Status |
|---|---|---|
| Age eligibility policy / DOB field, prevent underage registration, age assurance, restrict pending-check accounts, prevent adult-minor interaction | **P0** | **MISSING, entirely.** No birth-date/age/eligibility field exists anywhere in the schema. |
| Report suspected underage account | P0 | **FIXED** | `underage_suspected` is now its own report target type, and is exposed as a report reason on a public profile in the mobile app |
| Age investigation queue | P0 | **FIXED** | `GET /admin/reports?targetType=underage_suspected`; admin portal's Reports page has an "age investigation queue only" filter |
| Child-safety escalation procedure | P0 | MISSING | **Genuine product/legal decision** — see the question list below |

## Section 14 — GDPR and data privacy

| Requirement | Priority | Status |
|---|---|---|
| Data export, account deletion/erasure, retention mgmt, automated cleanup, privacy-policy versioning, consent mgmt, breach register, request deadlines, sensitive-access history, legal holds, third-party processing register, data minimisation, secure backup retention | **P0** | **ALL MISSING.** Zero GDPR-related code anywhere. Matches SECURITY_AUDIT.md's existing "Remaining risks #1" — account deletion needs a product decision (hard-delete vs. anonymize) plus a Supabase service-role key this repo doesn't have. |

## Section 15 — Google Cloud Translation management

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Per-user daily limit, hard monthly budget, dedup/caching | — | IMPLEMENTED | `TranslationQuota`, `Translation` cache, race-fixed in prior audit |
| Credentials never exposed to mobile | — | IMPLEMENTED | Confirmed |
| Usage tracking by account/language | P1 | PARTIAL | Only a single global monthly counter exists, no breakdown |
| Admin-visible cost estimate, cache-hit-rate, error-rate, usage alerts, abnormal-usage detection, emergency disablement | P1 | MISSING | No `translation.controller.ts` exists — zero admin-facing endpoint for any of this; enforcement is backend-only with no visibility/override surface |

## Section 16 — Emergency feature controls

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Feature-flag store + admin CRUD | — | IMPLEMENTED | `admin-feature-flags.service.ts` |
| Audit logging on flag changes | — | IMPLEMENTED | |
| **Flags actually gate registration/posting/Universe/Destiny/connections/messaging/anon-posting/uploads/links/translation/maintenance-mode** | **P0** | **FIXED.** New `FeatureFlagsService` (`api/src/feature-flags/`), a short-TTL cache in front of the `FeatureFlag` table, invalidated immediately whenever an admin changes a flag. Each of the 11 keys below is checked at its real call site — flipping one in the admin portal now actually does something, with a clear 503 and message, in real time, no redeploy: <br>• `registration_disabled` — blocks first-time profile creation only, not editing an existing one<br>• `posting_disabled` — blocks new thoughts and replies<br>• `universe_disabled` — blocks the Universe feed<br>• `destiny_disabled` — blocks Destiny<br>• `connections_disabled` — blocks new connection requests (not existing connections/messaging)<br>• `messaging_disabled` — blocks sending messages<br>• `anonymous_posting_disabled` — blocks posting unless the author has revealed their identity<br>• `uploads_disabled` — blocks saving a new profile photo URL (can't block the raw Supabase Storage upload itself, which bypasses this API entirely — a pre-existing architecture gap noted in SECURITY_AUDIT.md risk #3)<br>• `external_links_disabled` — blocks a URL-like pattern in a thought, reply, or message<br>• `translation_disabled` — falls back to untranslated text, consistent with every other reason translation doesn't happen (no API key, quota exhausted, API failure) — doesn't throw, by design<br>• `maintenance_mode` — a global guard blocking everyone except admins and two explicitly allowlisted actions (filing a report, deleting your own account), per the spec's "preserve access to reporting, safety information and account recovery"<br><br>**Scoping note on "User login":** the spec lists this as its own toggle, but this app has no backend login endpoint — sign-in is 100% client-side Supabase, never touching this API, so there's nothing here to intercept. `maintenance_mode` is the practical equivalent (nothing works once it's on, for anyone non-admin) rather than building a second flag that would do the same thing under a different name. |

## Section 17 — System health and recovery

| Requirement | Priority | Status |
|---|---|---|
| Backend/DB/API-latency/CPU/memory/storage monitoring, failed-job/push/email/translation-availability tracking, backup/restore-test status, configurable outage/incident alerts | P1 | **MISSING, entirely.** `NestJS Observe` is configured in `app.module.ts` per `AGENTS.md` but is opt-in via `OBSERVE_APP_KEY` (see below) and isn't admin-portal-surfaced regardless. |

## Section 18 — Admin dashboard

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Total/active users, new thoughts, open/total reports | — | IMPLEMENTED | `admin-dashboard.service.ts` returns these 5 numbers today |
| New registrations, active connections, critical incidents, content awaiting moderation, blocked security requests, translation usage, system health, recent admin actions | P1 | MISSING | Not returned by the dashboard endpoint |
| Search/filter/pagination/sort/date-range on the dashboard itself | P1 | MISSING | Controller takes no params |

---

## Decisions — answered

1. **18+ only** → confirmed. §13's age-gating is now built (backend half).
2. **CSAM/grooming detection vendor** → hold off for now. Basic keyword/pattern moderation (hate speech, spam, scams, self-harm language) can still be built without one — still outstanding, see §3/§8.
3. **Account deletion approach** → anonymize, not hard-delete. Built — no service-role key was needed.
4. **Admin RBAC tiers** → build the 5 suggested roles. Built.

## Decisions still needed before further implementation

1. **Age-assurance method/vendor**, if any beyond self-attestation — a paid service, which the spec itself says not to add without your approval. Current state is self-attestation only (a date-of-birth field), which the spec itself says is never sufficient alone.
2. **Real child-safety escalation contact/process** (§4, §13) — not a placeholder; needs an actual name/email and an operational definition of "lawful evidence preservation" for this app.
3. **Budget/appetite for real uptime monitoring** (§17): enable NestJS Observe (`npx @nestjs/observe link`, free tier exists per `AGENTS.md`) vs. a bare-bones in-house health endpoint only.
4. **What's next**: GDPR data export, the security monitoring dashboard, admin reauthentication/session-timeout, or come back to the automated moderation pipeline (explicitly deferred per your decision — keyword/spam/link-based, no paid CSAM vendor)?

(Mobile UI for age gating, and feature-flag wiring, are both now done.)

## What changed, pass 4: Admin Roles + Support (ticket assignment) + Analytics, admin portal redesign

Following your go-ahead on the Supabase service-role key, and the decision to reuse Reports (not a separate ticket model) for Support:
- New `api/src/admin/supabase-admin.service.ts` — wraps `@supabase/supabase-js`'s Admin API (`SUPABASE_SERVICE_ROLE_KEY`, unset by default). New `AdminRolesService`/`Controller`: list admins, create a pre-confirmed admin account, grant/change/revoke access — Super Admin only, audit-logged, can't change/revoke your own access.
- `Report.assignedAdminId` + `PATCH /admin/reports/:reportId/assign` — closes §4's "moderator assignment" gap. A separate, less-privileged `GET /admin/reports/assignable-admins` (gated by `resolveReports`, not `manageAdminRoles`) backs the assignee picker so a Moderator can use it without needing Super Admin.
- `GET /admin/analytics` — user/content/connection/report/moderation/translation metrics beyond the original 5-stat dashboard.
- Admin portal: left sidebar (style only — not the unrelated flights/airports feature set from the reference screenshot), consistent white-card styling throughout, three new pages (Admin Roles, Support, Analytics).

**Still needs your action**: Admin Roles does nothing in production until `SUPABASE_SERVICE_ROLE_KEY` is set directly in Render's environment variables (never in a tracked file) — see .env.example for what it is and where to get it.

## What changed, across both passes

**Pass 1 (vulnerability fixes):**
- `api/src/notifications/notifications.service.ts` — stopped leaking real actor/sender ids into push notification `data` payloads (§7).
- `api/src/admin/admin-reports.service.ts`, `admin-reports.controller.ts`, `admin.schemas.ts` — reported message content no longer in the general reports list; reason-required, audit-logged `getMessageEvidence()` path added (§5, §12).
- `admin/src/app/reports/page.tsx`, `admin/src/lib/admin-api.ts` — reports UI updated to match.

**Pass 2 (decisions-cleared implementation), following your answers — 18+ only, hold off on CSAM vendor, anonymize on deletion, build the 5 RBAC tiers:**
- `api/src/auth/current-user.ts`, `supabase-auth.provider.ts`, `api/src/admin/admin.policy.ts` + all 5 admin controllers — 5-tier RBAC (§11), backward compatible.
- `api/src/destiny/destiny.service.ts` — excludes banned/suspended authors (§6).
- `api/prisma/schema.prisma` (+ migration), `api/src/users/*`, `api/src/thoughts/*`, `api/src/admin/*`, admin portal reports page, mobile `ProfileScreen`/`PublicProfileScreen` — 18+ age gating + age-investigation queue, fully end-to-end (§2, §4, §13).
- `api/src/users/users.service.ts`, `users.controller.ts` — `DELETE /profiles/me`, anonymize-on-deletion (§2, §14).

**Pass 3 (feature-flag wiring, your explicit go-ahead; moderation pipeline deferred per your call):**
- New `api/src/feature-flags/` module (`FeatureFlagsService`, `MaintenanceModeGuard`) — see §16 above for the full list of what's now actually gated.
- `api/src/users/users.service.ts`, `thoughts/thoughts.service.ts`, `destiny/destiny.service.ts`, `connections/connections.service.ts`, `messages/messages.service.ts`, `translation/translation.service.ts`, `admin/admin-feature-flags.service.ts` — each gated call site + cache invalidation on admin writes.
- Admin portal's Feature Flags page — quick-add buttons for the 11 known keys, to cut typo risk now that a flag actually does something.

**Still open, not yet touched:** automated content moderation (§3, §8 — explicitly deferred to later, no CSAM vendor per your call), security monitoring dashboard (§10 — needs an auth-events source, since login is 100% client-side Supabase), GDPR beyond deletion (data export, retention, consent, breach register — §14), system health monitoring (§17), reauthentication-before-sensitive-actions and session timeout (§11).
