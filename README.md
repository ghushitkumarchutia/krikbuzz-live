# Krikbuzz Live

Krikbuzz Live is a mobile-first cricket match centre for India AI Open. Opening `/` starts a public `demo` feed. Sign in as a fan to predict or as the private administrator to advance one delivery. Read the public chat, join as a fan or ask a question against the match ledger. Posting and supported AI answers require a configured provider. The introduction and account panel remain available while play continues.

**Release status** · [Public repository](https://github.com/ghushitkumarchutia/krikbuzz-live) · [Acceptance report and submission checklist](docs/submission.md) · [Measured results](docs/verification.md)

**Live URL** · No public application URL has been verified. The localhost links below are for development. Provider-backed features are disabled by default. Do not submit a local URL or use a shared fan account for personal data.

## Local setup

Use [Node 24.24.0](https://nodejs.org/en/blog/release/v24.24.0), bundled npm 11.21.3, Git, Docker with the Compose plugin, curl and [Playwright browser dependencies](https://playwright.dev/docs/intro). The local checks used macOS arm64, Docker Desktop Engine 29.8.2 and Compose 5.6.0. The approved live host baseline and firewall policy are in [the runbook](ops/runbook.md). This is a single npm package.

Start Docker. With nvm installed, clone the repository and run these commands in order. Skip the first two commands in an existing checkout.

```sh
git clone https://github.com/ghushitkumarchutia/krikbuzz-live.git
cd krikbuzz-live
nvm install
nvm use
node --version
npm --version
npm ci
npm run setup:local
docker compose up -d --wait postgres redis
npm run db:worker
npm run db:migrate
npm run db:seed
npm run users:provision
npm run users:provision -- --public-fans
npm run dev
```

Open [the development app](http://localhost:5173). Vite proxies HTTP to Fastify on port 3000. Use the exact localhost origin. This starts Vite, one API with its scheduler and a separate worker. Prefer one startup mode at a time. The API schedules even with zero WebSocket clients. Stop it with Ctrl+C. PostgreSQL and Redis bind to loopback on 55432 and 56379.

`npm run setup:local` copies [.env.example](.env.example) only if `.env` is absent. It creates environment-specific credentials, VAPID keys and test logins under the private, ignored `.local` directory. Existing files are preserved. For an existing checkout, rerun setup, storage startup, worker bootstrap, migration, seed and provisioning in that order. Bootstrap creates a separate worker role and a read-only backup role. The ordered migration list in `scripts/migrate.ts` includes `005_live.sql` for delivery auditing followed by `005_chat.sql` for chat admission and publication, then `006_push.sql` for wicket subscriptions. All seven checksums use full filenames. Do not upload this directory, copy it to production, or publish the generated passwords. The application and migration owner use separate PostgreSQL roles. Only the one-shot provisioning script can create the private administrator through the setup process.

### Test logins

The explicit `--public-fans` step creates these disposable **fan-only** identities on the synthetic demo. The passwords below are public by design. Anyone can use these accounts and see their predictions. Never reuse these passwords or enable a personal push subscription on a shared login. Create a fresh fan for independent picks and device checks. Both logins were checked locally. Repeat on the public deployment.

| Display name | Email                         | Public demo password      |
| ------------ | ----------------------------- | ------------------------- |
| River Stand  | `river-stand@example.invalid` | `Public demo River Stand` |
| Hill Stand   | `hill-stand@example.invalid`  | `Public demo Hill Stand`  |

The default command separately provisions these private local accounts. Keep all generated values outside Git.

| Local account | Sign-in                   | Password                                     |
| ------------- | ------------------------- | -------------------------------------------- |
| Fan 1         | `fan-one@example.invalid` | Local `fan-one` entry in `.local/users.json` |
| Fan 2         | `fan-two@example.invalid` | Local `fan-two` entry in `.local/users.json` |
| Administrator | `admin@example.invalid`   | Private `admin` entry in the same file       |

A new fan can also register through the browser. Passwords must have 15–128 characters. Spaces are allowed. The server normalizes email case, hashes passwords with [Argon2id](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and stores only digests of random Bearer tokens. Sessions expire after 12 hours. Reloading clears the browser's in-memory token. Sign out explicitly to revoke a session.

## Project layout and build

Use the root package and lockfile for the API, browser and scripts. Paths below are relative to the repository root.

| Location                                         | Responsibility                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/src/main.ts` and `server/src/app.ts`     | Process lifecycle and Fastify assembly, including `GET /api/health`.                                                                                                                                                                                                                                                          |
| `server/src/` infrastructure                     | `config/` validates the environment, `database/` manages PostgreSQL, `middleware/` handles common request checks and `observability/` holds structured logging.                                                                                                                                                               |
| `server/src/modules/`                            | Authentication, delivery transactions, predictions, chat reservations, AI requests and factual validation. Voice accepts bounded audio for transcription. Push validates subscriptions and signs encrypted deliveries in the worker.                                                                                          |
| `server/src/realtime/` and `server/src/workers/` | Ordered WebSocket fan-out, Redis notices and PostgreSQL repair. A separate process leases commentary, summaries and per-device sends.                                                                                                                                                                                         |
| `shared/`                                        | HTTP types, ordered events and the three prediction labels. The independent examples in `tests/fixtures/` define expected behavior.                                                                                                                                                                                           |
| `web/src/`                                       | `features/` holds the landing page, account panel, match centre, predictions, chat and Ask. The PWA saves a public card in IndexedDB. `realtime/socket.ts` resumes from applied cursors. `components/ConnectionStatus.tsx` uses the HTTP client in `services/api.ts` to check service availability and retry after a failure. |
| `db/` and `scripts/`                             | Versioned SQL, the demo seed, one-shot setup commands and the local development launcher.                                                                                                                                                                                                                                     |

The [Tailwind 4.3.5 release](https://github.com/tailwindlabs/tailwindcss/releases/tag/v4.3.5) and [matching Vite plugin](https://raw.githubusercontent.com/tailwindlabs/tailwindcss/v4.3.5/packages/@tailwindcss-vite/package.json) are pinned in the root development dependencies. `npm ci` installs both. Vite uses the [official Tailwind integration](https://tailwindcss.com/docs/installation/using-vite) with `web/src/styles/tailwind.css` as the only stylesheet entry. Keep complete utility names in the React source.

`npm run build` compiles the API to `dist/server/src/main.js` and the one-shot scripts to `dist/scripts/`. Vite writes the client and its compiled stylesheet to `dist/web/`. The post-build script hashes the actual assets and service worker source to produce `/sw.js`. Caddy serves only that web directory. The Docker image runs the compiled API as a non-root user.

## Local HTTPS and verification

After setup and provisioning, these checks run on the local development database. They create synthetic accounts and temporary matches. Keep this environment separate from any live release.

```sh
npm run typecheck
npm test
npm run test:integration
npm run test:contract
npm run build
docker compose up -d --build --wait
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt .local/caddy-root.crt
curl --fail --cacert .local/caddy-root.crt https://localhost:8443/api/health
npx playwright install chromium firefox webkit
npm run test:e2e
npm run verify:ledger
npm audit --audit-level=high
```

The [local HTTPS app](https://localhost:8443) uses Caddy's local CA. A browser without that CA in its trust store will report an untrusted issuer. Use Vite for interactive development. The curl command verifies this server against its own public CA certificate. Playwright permits the local certificate only in its disposable test contexts. Caddy routes to two independent API processes, and the health checks in the browser suite verify both instance IDs.

The [CI workflow](.github/workflows/ci.yml) targets Ubuntu. Check the final revision in Actions before deployment. [Hosted status](docs/submission.md) is tracked separately. The reference contract is in [tests/fixtures/contract.json](tests/fixtures/contract.json). The browser connects directly through Caddy. Use the exact URL and query names below for contract clients.

| Method and path                                              | Body or authorization                                        | Successful result                                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                                            | Public                                                       | `{"status":"ok"}`                                                                                                                 |
| `POST /api/auth/signup`                                      | JSON `{email,password,name}`                                 | `{token,user}` with role `fan`                                                                                                    |
| `POST /api/auth/login`                                       | JSON `{email,password}`                                      | `{token,user}` with the stored role                                                                                               |
| `POST /api/auth/logout`                                      | `Authorization: Bearer <token>`                              | `{"status":"ok"}` and revocation                                                                                                  |
| `GET /api/matches`                                           | Public                                                       | `{matches}` with `demo`, live score, cursors, target and database time                                                            |
| `GET /api/matches/:id/balls?since=<seq>`                     | Public, default 0                                            | `{balls}` with every subsequent committed ball in ascending order                                                                 |
| `/ws?matchId=<id>&since=<seq>`                               | Raw WebSocket                                                | One `type=ball` JSON frame per delivery. Optional `updatesSince=<rev>` adds ordered chat, ranking, commentary and summary frames. |
| `GET /api/matches/:id/state` and `/history?before=<seq>`     | Public                                                       | Consistent snapshot and previous 60 deliveries respectively                                                                       |
| `POST /api/matches/:id/predictions`                          | Fan Bearer, `{innings,over,bucket}`                          | `{prediction}`. A duplicate or closed target returns 409.                                                                         |
| `GET /api/matches/:id/predictions/me`                        | Fan Bearer                                                   | `{predictions}` ordered by newest target                                                                                          |
| `GET /api/matches/:id/leaderboard`                           | Public                                                       | `{leaderboard}` with shared ranks, stable user IDs, display names and points                                                      |
| `POST /api/matches/:id/simulate`                             | Admin Bearer, empty body or `{}`                             | `{ball}` after commit                                                                                                             |
| `POST /api/matches/:id/chat`                                 | Fan Bearer, `{text}`                                         | `{message}` on acceptance, 422 for abuse, 429 and `Retry-After` for throttling, 503 if no moderation decision is available        |
| `POST /api/matches/:id/ask`                                  | Public, `{question}`. A supplied Bearer token must be valid. | `{answer}` for grounded answers and factual refusals. Provider failures return 503.                                               |
| `POST /api/matches/:id/voice`                                | Fan Bearer and raw WebM or MP4 audio, at most 1 MiB          | `{transcript}`. Review and submit separately through Ask.                                                                         |
| `GET /api/push-config`                                       | Public                                                       | `{publicKey}` with a null key when disabled                                                                                       |
| `POST /api/matches/:id/push-subscriptions`                   | Fan Bearer and `{endpoint,keys:{auth,p256dh}}`               | `{subscriptionId}`                                                                                                                |
| `DELETE /api/matches/:id/push-subscriptions/:subscriptionId` | Owning fan Bearer                                            | `{subscriptionId}` after revocation                                                                                               |

The returned user contains only `id,email,name,role`. Failures use `{error:{code,message}}` and an `X-Request-Id` header. Signup accepts ten attempts per IP per minute. Login limits are ten failures per normalized account and 60 per IP per ten minutes. A 429 includes `Retry-After`.

## Architecture and trust boundaries

```mermaid
flowchart LR
  Browser[React client] <-->|HTTPS and WSS| Edge[Caddy]
  Edge <--> A[API and hub A]
  Edge <--> B[API and hub B]
  A <--> DB[(PostgreSQL)]
  B <--> DB
  A <--> Redis[Redis heads]
  B <--> Redis
  Worker[Background worker] <--> DB
  Worker --> Redis
  A -->|Chat and Ask| AI[OpenAI Responses]
  B -->|Chat and Ask| AI
  Worker -->|Ball or closed innings| AI
  A -->|Voice| STT[OpenAI transcription]
  B -->|Voice| STT
  Worker -->|Encrypted wicket| Push[Push service]
  Push --> SW[Service worker]
  SW <--> Browser
  Browser <--> Card[(Public scorecard)]
```

**Fan chat.** Each replica locks the fan before counting messages in the last ten seconds and unexpired reservations for the match. The sixth occupied slot returns 429. A ten-second reservation holds no message text. The server releases the transaction before classification, then rechecks the fan, session and reservation while finalizing. The message, revision and optional 24-hour retry key commit together. A separate budget limits failed attempts to 30 per fan per minute. The snapshot contains the latest 50 messages. The client deduplicates by message ID and pauses scrolling when the reader moves away from the latest message.

**Ask the match.** Ask about the top scorer, score, wickets, overs, run rate, a named batter, last delivery, completed over total, target or runs needed. Use full player names and specify an innings when relevant. The API captures the current round, roster and sequence before inference. The model selects an intent, scope, entity and permitted sentence. The server checks them against the question, runs fixed parameterized queries through the captured sequence and fills the slots. Batting runs exclude extras. Round leaders include dismissed players and every tie. Unknown or ambiguous requests receive “I can’t answer that from the stored match data.” Unsupported questions can be refused before inference. The accepted phrasing is deliberately constrained and may refuse an unfamiliar paraphrase.

**Provider isolation.** A replica allows eight classifications and four questions concurrently. Deadlines are four and six seconds respectively. Ask permits 20 attempts per principal or anonymous IP per minute. Chat messages and questions accept 1–500 nonblank Unicode characters. With AI enabled, message text, questions and relevant cricket inputs go to OpenAI. No session token, email or database credential is sent. Response storage is disabled. Check the [provider data policy](https://developers.openai.com/api/docs/guides/your-data) for retention details. Request logs exclude user text. Only the API and worker receive a server-side key.

## Innings summaries and device features

Use the built HTTPS site for installation and notifications. See [architecture](ARCHITECTURE.md), [contracts](docs/contract.md), [walkthrough notes](docs/walkthrough.md) and the [operations guide](ops/runbook.md). No public deployment or external provider usage is claimed here.

- **Innings recap** appears beside the closed card in Feed. The summary worker checks one headline and three distinct evidence IDs. Failed or pending generation remains visible. Run `npm run verify:ledger` to distinguish missing work from outstanding work.
- **Offline scorecard** works after a successful visit and worker activation with site storage enabled. Install the app or add it to the Home Screen, close it and reopen offline. Confirm the score, timestamp and last delivery. Reconnect to replay. A fresh or cleared profile needs an online visit first.
- **Wicket alerts** require a fan login, a normal Web Push profile, a configured contact and an approved push service. Use **Notify me of wickets** in Feed and the same control to opt out. On iOS use the installed Home Screen app. See the [notification and voice setup](ops/runbook.md#wickets-and-voice).
- **Voice Ask** uses the signed-in fan’s recording control in Ask. Record up to 12 seconds. Stop sends the audio for transcription. Cancel discards a recording. Edit the result, then submit manually. Typing remains available on devices without microphone access or supported MediaRecorder formats. Two transcription calls can run per API, each with a 12-second deadline and a shared limit of six clips per fan per minute.

## Provider verification

The gated check uses [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) with strict structured output and [GPT-Transcribe](https://developers.openai.com/api/docs/guides/speech-to-text) with a synthetic WAV. No key is required for the local preflight. On macOS, create the input once. On another OS, place a synthetic WAV containing the same question at the same private path.

```sh
say -o .local/question.wav --data-format=LEI16@16000 'Who is the top scorer?'
npm run test:live
```

The default checks validate input configuration and audio locally. Live requests are skipped. Only after funding and permission are confirmed, provide `OPENAI_API_KEY_FILE` as a private file path, confirm project limits in the provider dashboard and explicitly opt in with `RUN_PROVIDER_CHECKS=yes npm run test:live`. That command sends a synthetic classification prompt and the WAV. Record latency, usage, rate-limit headers and the account quota without storing credentials. Include `RUN_COMMENTARY_CHECKS=yes` for a separate real commentary sample. A passing offline preflight gives no evidence of paid model access.

`INTERACTIVE_AI_ENABLED=false` and `COMMENTARY_ENABLED=false` are independent defaults. Enable the first for Chat, Ask and voice and the second for commentary and summaries. Leave both off for the local outage profile. Set a protected `OPENAI_API_KEY_FILE` outside the checkout for any authorized deployment and recreate the affected services. The browser never receives this key. Set `OPENAI_API_KEY_FILE` to a private, readable file and enable dispatch only with explicit provider and billing approval. Restart the worker. The worker sends one delivery’s outcome and participants to the [Responses API](https://developers.openai.com/api/docs/guides/structured-outputs), enforces a five-second deadline, verifies allowed clauses and fills data slots from that delivery. No model call runs in the delivery transaction. Four slots claim 30-second leases. A disabled worker leaves jobs pending. Enabling it can incur charges for the entire backlog.

## Scoring, replay and prediction rules

The live demo cycles through two five-over innings per round. `seq` counts attempts across rounds. A wide or no-ball adds one extra, consumes no legal ball and locks the over. The run rate uses legal balls. A score of `4.5` overs means 29 legal deliveries. The chase target is the first total plus one. A successful chase, ten wickets or 30 legal balls closes the innings, with the final score preserved.

A prediction always targets the advertised `{innings,over}`. One permanent row per fan and target is enforced inside the same match lock as the first attempt. Submit the exact en dashes. Six legal deliveries settle the full over including extras. A partial or unreachable over is void. Points accumulate across rounds.

| Pick / actual | `0–5` | `6–10` | `11+` |
| ------------- | ----: | -----: | ----: |
| `0–5`         |    10 |      3 |     0 |
| `6–10`        |     3 |     10 |     3 |
| `11+`         |     0 |      3 |    10 |

Use an optional `Idempotency-Key` for the same simulation or prediction retry for 24 hours. A changed prediction with the same key conflicts. Shared budgets allow 120 prediction attempts per fan and six steps per administrator per minute. Upgrades allow 300 attempts per IP per minute and 150 concurrent sockets.

Redis carries committed sequence and revision heads. Each hub also polls active matches every 200 ms. The browser resumes from its last contiguous cursors. Only the opt-in stream receives revisions. Each socket drains ordered history before live events. A slow reader pauses above 256 KiB and can reconnect after a 1013 close. See the [operations guide](ops/runbook.md) for diagnostics and backups.

## Local verification

The [local verification record](docs/verification.md) lists test counts, cadence, reconnection and load results, including unsuccessful timing checks.

Run `TARGET_ORIGIN=https://localhost:8443 NODE_EXTRA_CA_CERTS="$PWD/.local/caddy-root.crt" npm run probe` then use the same variables for `npm run load:live`. The default run opens 50 plain WSS clients for at least ten minutes and 240 new balls. Record the environment via `LOAD_REGION` and `RELEASE_SHA`. Use a separate synchronized client for public testing. Run `npm run reconcile:load -- .local/live-<timestamp>` on the matching database, or supply a second path containing a headerless ordered SQL export of `seq,generatedAtMs`. Preserve inconclusive runs. With the same origin and Playwright installed, run `node tests/render.ts` during the load to measure two additional browser contexts. Run `npm run verify:ledger -- --cadence` on an uninterrupted test database. It checks all available history, including downtime. Use `--commentary --summaries` after an authorized drain.

For the mixed outage check on a disposable localhost project, supply `RUN_WRITE_LOAD=yes LOAD_TRAFFIC=outage` as well as the origin and CA. This creates a synthetic fan, submits picks and checks for 503 on chat and supported questions. The authorized `LOAD_TRAFFIC=mixed` profile expects successful model-backed traffic and creates public test messages. Use a dedicated test deployment. Keep the latency and SQL checks unchanged for both.

The default browser suite exercises real provider outages on the disabled stack. The two-fan success test uses a test-only provider transport with PostgreSQL and Redis on the same local development stack. It creates a clearly labeled browser-check message. To check real AI on an authorized local stack, enable the interactive provider and use `RUN_PAID_BROWSER=yes`. The live corpus checks require `RUN_PROVIDER_CHECKS=yes` and `RUN_DAY3_CHECKS=yes`. The separate 100-ball sample requires `RUN_PROVIDER_CHECKS=yes` and `RUN_100_BALL_CHECK=yes`. For either, run `node --env-file=.env --test tests/live/day3.test.ts` against an isolated local database with the normal commentary worker disabled. Real model tests incur charges. Use only with explicit funding approval.

The public deployment, independent mixed run, paid model quality and backlog drain, physical phone, VoiceOver, hosted CI, operator notifications and off-host recovery require separate evidence. Provider-backed summaries, device installation, OS notification receipt and spoken phone checks remain external release gates. For an authorized I4 check run `RUN_PROVIDER_CHECKS=yes RUN_SUMMARY_CHECKS=yes node --env-file=.env --test tests/live/summary.test.ts` on an isolated local stack with the background AI worker disabled.

### Evaluation ledger

The [acceptance report](docs/submission.md) maps mandatory M1–M7, G1–G2 and all three bonuses to checks. The point values are the published weights. No points are claimed.

| Area and points                  | Implemented locally                                                              | Remaining gate                              |
| -------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------- |
| Auth and roles · 10              | Fan and admin permissions, session revocation, audit and safe keyed retries      | Public verification                         |
| Live feed and data model · 12    | Deadline contention, replay, legal balls, two-innings loop and persistent roster | Live cadence and operational checks         |
| Realtime · 20                    | Raw WS, replay, backpressure, cross-hub polling and Redis failover               | Independent public 50-client and mixed runs |
| Predictions and leaderboard · 15 | First-attempt locking, unique picks, atomic points and live rankings             | Public concurrent verification              |
| Fan chat · 10                    | Per-match reservations, cross-hub limits, conditional publication and replay     | Live provider moderation accuracy           |
| AI features · 18                 | Commentary leases, grounded Ask, adversarial fixtures and recovery               | Real provider checks and drained backlog    |
| Engineering and M7 UX · 15       | Type and build gates, browser tests, SQL checks, TLS, local backup and restore   | Hosted CI, public deployment and history    |
| G1 and G2                        | Two Redis-connected hubs, grounded innings recaps, recovery and ordered updates  | Public G1 run and real model I4 evidence    |
| Bonus · +30                      | Wicket push, offline scorecard and voice Ask implemented                         | Live B1, B2 and B3 on supported devices     |

## AI usage log

| Date        | Assistance                                                                                                                                               | Verification and decision                                                                                                                                                                                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 21 Dec 2026 | Codex assisted with specification review, technical research, architecture and scheduling.                                                               | Compared endpoint literals and evaluation allocations to the assigned brief. Kept the [earlier organizer cutoff](https://acciojob.com/aiopen/rules) for planning.                                                                                                                               |
| 21 Dec 2026 | Codex assisted with Day 1 scaffolding, implementation, browser checks, SQL checks and troubleshooting.                                                   | Checked exact npm versions, native builds and role isolation. Replaced a failed shell bootstrap with SQL, corrected a deprecated logger option and tested clean initialization. No deployed model result or commit is claimed.                                                                  |
| 21 Dec 2026 | Codex helped reorganize the existing sources, integrate Tailwind and build the public landing page.                                                      | Confirmed the new compiled paths, repeated setup on a fresh database and corrected header wrapping at 320 pixels. Checked navigation, keyboard focus and recovery after a failed health request in Playwright.                                                                                  |
| 22 Dec 2026 | Codex assisted with delivery transactions, socket replay, prediction settlement, the worker, UI and validation.                                          | Verified the committed ledger, two independent hubs, SQL reconciliation, role boundaries and a disposable restore. Distinguished offline guard tests from paid generation.                                                                                                                      |
| 23 Dec 2026 | Codex assisted with the chat concurrency design, scoped queries, worker recovery, browser integration and tests.                                         | Checked SQL races and fixture oracles. Isolated cooldown state between tests. Provider, device and deployment evidence is tracked separately.                                                                                                                                                   |
| 23 Dec 2026 | Codex (GPT-6) assisted with Day 4. It connected the existing jobs, implemented the offline shell, alerts and voice and wrote regression checks.          | Verified SQL roles and changed an upsert that needed protected key reads. Used a local certificate pin for the worker tests. No production credentials, live AI calls or commits were used. See [verification](docs/verification.md) for the remaining device checks.                           |
| 24 Dec 2026 | Codex (GPT-6) assisted with Day 5 contract review, concurrency diagnosis, test logins, independent ledger checks, release selection and recovery drills. | Kept the production lock deadline and 100-request races. Bounded competing test files, checked actual browser errors, compared deliveries with SQL and verified encrypted local restore. Kept unavailable provider and public checks open. Changes remain uncommitted pending developer review. |

Trace the earlier work in Git with `git log --reverse --oneline`. Day 1 spans `dbdd4d0` through `6bf046e`, Day 2 `4bca9bf` through `5928653`, Day 3 `ea96670` through `9d61cca` and Day 4 `0b1e9b8` through `021d239`. Dates above describe assistance. Commit dates come from Git. Earlier entries without a recorded model identifier retain the tool name. Before submission, complete the developer review and record actual final commit references.
