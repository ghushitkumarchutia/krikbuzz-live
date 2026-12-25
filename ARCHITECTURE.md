# Krikbuzz Live architecture

This document describes the local release candidate. The [verification log](docs/verification.md) separates local results from public release gates. The [runbook](ops/runbook.md) covers setup, incidents, backup and rollback.

## Runtime boundaries

```mermaid
flowchart LR
  UI[React match centre] <-->|HTTPS and WSS| C[Caddy]
  C -->|Static assets| Files[dist/web]
  C <--> A[API A / hub A / scheduler]
  C <--> B[API B / hub B / scheduler]
  A <--> DB[(PostgreSQL)]
  B <--> DB
  A <--> R[(Redis heads)]
  B <--> R
  W[Leased worker] <--> DB
  W --> R
  A -->|Moderation, Ask, transcription| AI[OpenAI]
  B --> AI
  W -->|Commentary and recaps| AI
  W -->|VAPID and encrypted payload| PS[Browser push service]
  PS --> SW[Service worker]
  SW <--> UI
  SW --> Cache[(Versioned public shell)]
  UI <--> Saved[(IndexedDB public scorecard)]
```

- [API entry](server/src/main.ts) starts scheduling, rooms, upgrades and cleanup. [Fastify assembly](server/src/app.ts) binds routes to one database pool. Per-process scheduler pools reserve access to the delivery transaction. Both replicas accept a reconnect.
- [Worker entry](server/src/workers/main.ts) runs separately. No model or push request holds a delivery lock. PostgreSQL stores source facts, cursors and jobs. Redis carries hints. Lost hints trigger no loss of committed data because a hub polls active heads every 200 ms.
- [Web entry](web/src/main.tsx) mounts React and registers the production service worker. [MatchCentre](web/src/features/match/MatchCentre.tsx) keeps Feed, Predict, Rankings, Chat and Ask on the same stream. Auth tokens remain in memory. The service worker never caches API responses. Drafts and private picks stay outside the offline record.
- Caddy serves the built shell and proxies `/api/*` and `/ws`. Production publishes only ports 80 and 443. Only internal health checks access readiness and metrics. The worker alone gets the private VAPID mount. The API and worker use distinct PostgreSQL grants. Migration, provisioning and backup access stay separate.

## Commit and replay

```mermaid
sequenceDiagram
  participant P as Prediction or scheduler
  participant D as PostgreSQL
  participant H as Hubs A and B
  participant F as Fan
  participant W as Worker
  P->>D: Lock match, validate pick or delivery
  D->>D: Update rows, cursors, settlements and jobs
  D-->>P: Commit
  P-->>H: Local wakeup and Redis head
  F->>H: Connect with since and optional updatesSince
  H->>D: Read committed head and bounded pages
  H-->>F: Ordered balls through head, then opted-in revisions
  H->>D: Compare head again before live tail
  W->>D: Claim available work and commit lease
  W->>W: Call provider, validate against immutable facts
  W->>D: Lock match, fence lease, save result and revision
  W-->>H: Post-commit head
  H-->>F: Referenced update after throughSeq
```

[Simulation](server/src/modules/match/simulate.ts) and prediction writes serialize on the same match row. The scheduler rechecks the due time under that lock. The first attempt locks a target even on an extra. A closed partial over is void. A full over settles once. The sequence spans all five-over innings and rounds. Only legal balls count towards 30. Ten wickets or a successful chase end an innings early. The next due time derives from real generation time. A stopped host leaves a visible gap in history.

The initial state uses one repeatable-read transaction. A socket drains ball pages from its exclusive cursor before applying revision pages through that head. Live heads can advance during replay. The hub checks again before idling. Above 256 KiB buffered it waits for the reader to drain towards 64 KiB. A stalled socket can close with 1013. [The reducer](web/src/features/match/matchReducer.ts) ignores duplicates, buffers up to 128 future balls, and only advances contiguous cursors. The socket repairs missing balls through HTTP and reconnects for missing revisions. It marks backwards heads inconsistent. The UI disables time-sensitive actions while stale.

## Data and trust

| Rows and access path                       | Invariant                                                                                                                                                                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`, `sessions`, `rate_windows`        | Server-issued roles, Argon2id passwords and revocable 12-hour sessions. Only a SHA-256 digest of the random token is stored. Shared windows count attempts across hubs.                                                                                               |
| `matches`, `players`, `innings`, `overs`   | One current innings and one open prediction window per match. A target can point into the next innings. The roster and closed innings survive rollover.                                                                                                               |
| `balls(match_id,seq)`                      | Unique physical delivery position. Index on match, innings and sequence supports scoped facts and cards. Score and next target are captured per delivery.                                                                                                             |
| `predictions`, `standings`, `request_keys` | One pick per fan and target. Locked settlement updates points and the aggregate in the delivery transaction. Retry keys are scoped to the actor and operation.                                                                                                        |
| `match_updates(match_id,rev)`              | Unique type and source within a match. An update refers to a committed delivery prefix. A plain client receives only balls.                                                                                                                                           |
| `chat_reservations`, `chat_messages`       | Fan lock before counting recent sends and live reservations. Moderation runs outside locks. Recheck account and session, lock the match and consume the reservation when appending the message and revision. Index on fan, match and time supports the rolling limit. |
| `jobs`, `commentaries`, `summaries`        | Unique source jobs, indexed pending times and lease expiry. One persisted line per ball or recap per innings. Check lease ownership and expiry in the transaction that publishes the result.                                                                          |
| `push_subscriptions`                       | Match plus endpoint fingerprint is unique. Partial active-device index supports fan-out. The API can write but cannot select endpoint or key material. Restrict database, disk and backup access.                                                                     |

## AI, device and failure boundaries

[Commentary](server/src/modules/ai/commentary.ts) uses one delivery. [Ask](server/src/modules/ai/ask.ts) intersects supported intent and roster constraints with model output. The server computes figures at a captured cursor. Unsupported requests are refused. Moderation blocks unsafe text before persistence and fails closed on provider failure. [Summary](server/src/modules/ai/summary.ts) ranks batting contributions and over totals in one closed innings. The model selects phrasing and highlights from those facts. Verification checks the headline and each ID-text pair, including uniqueness. A short chase still has a total, legal count, extras and result. Card identity uses absolute innings number.

A worker can run four commentary jobs, one summary and four device sends concurrently. Claims use `SKIP LOCKED` and 30-second leases. A lost response can cause a repeated external call. Result uniqueness and lease fencing prevent a second revision. Retryable AI failures use backoff and jitter. Five failed attempts park work for recovery. Configuration errors need intervention. [Push](server/src/modules/push/send.ts) expands eligible devices in batches, checks revocation again after DNS, pins the validated public address, uses TLS for the original host and follows no redirects. TTL shrinks with age. The OS tag groups retries. Revocation cannot retract a notification already delivered.

[Voice](web/src/features/ask/recorder.ts) records only after an explicit action. The route checks authentication, rate, size, MIME and container before in-memory multipart transcription. A transcript is untrusted editable text. Only explicit submission invokes Ask. [Offline storage](web/src/pwa/offline.ts) atomically saves public cards, roster, recent deliveries and cursors. On a cold offline start chat and rankings start empty. Reconnect first catches up the ordered stream and then restores recent chat and rankings. No background write queue is used.

## Deployment and limits

The [production override](ops/compose.prod.yaml) selects the same preloaded revision tag for migration, both hubs and the worker. Verify the image ID independently because a tag can be reassigned. Only Caddy publishes ports. The data network is internal. Both API processes share the match lock and each can advance play while the other drains. Upgrade compatible services one at a time. The web mount contains a relative `current` link and an additive directory of hashed assets so a browser holding an older page can finish loading. Roll back the application and web bundle together, preserving the ledger.

The [ledger verifier](scripts/verify-ledger.ts) reads a repeatable snapshot, replays the reducer and separately sums stored deliveries by innings and over. SQL recomputes each award, void status and standing. The independent scoring fixtures cover reducer errors that replaying the same implementation could miss. The [encrypted backup](ops/backup.sh) captures the manifest and dump under one exported snapshot. A restore must match that manifest. An observed head ahead of a restored backup blocks automatic resumption.

In a local 50-socket sample, each hub held 25 clients. API container memory at that instant was about 140 MiB each, including the application, buffers and cache. This sample cannot isolate memory per connection. Sequences 5,856–5,915 averaged 401 bytes of plain JSON. At 100,000 recipients that is approximately 40 MB per delivery or 321 Mbit/s to send in one second, before TLS, WebSocket overhead, retransmissions, chat or replays. A synchronized reconnect also multiplies historical reads. These are capacity estimates only.

One host keeps local and live processes comparable. A second API protects against a process restart. Host, database and storage failure still interrupt the demo. A hot match serializes its writers. At 100,000 viewers, sockets, memory, repeated replay reads and outbound traffic need measurement first. Track event-loop delay, backpressure, database wait, commit-to-receipt latency and the slowest reader. Capacity work would partition rooms across hubs, share encoded frames, bound reconnect admission and separate storage and network capacity. Preserve a single ordered writer and durable replay source. The local 50-client check cannot demonstrate that scale.
