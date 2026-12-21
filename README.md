# Krikbuzz Live

A mobile-first cricket match centre for India AI Open, Full Stack Developer, Build. This checkout covers **Day 1, Foundation and Access**. The public landing page at `/` shows API reachability and links to the account forms. The introduction labels the planned match features as coming soon. The seeded `demo` match is at sequence zero. No live deliveries are scheduled in this milestone.

## Local setup

Use [Node 24.24.0](https://nodejs.org/en/blog/release/v24.24.0), bundled npm 11.21.3, Git, Docker with the Compose plugin, curl and [Playwright browser dependencies](https://playwright.dev/docs/intro). The local checks used macOS arm64, Docker Desktop Engine 29.8.2 and Compose 5.6.0. The approved live host baseline and firewall policy are in [the runbook](ops/runbook.md). This is a single npm package.

From the project root, with Docker running, use these commands in order.

```sh
nvm install
nvm use
node --version
npm --version
npm ci
npm run setup:local
docker compose up -d --wait postgres redis
npm run db:migrate
npm run db:seed
npm run users:provision
npm run dev
```

Open [the development app](http://localhost:5173). Vite proxies HTTP to Fastify on port 3000. Use the exact localhost origin. The development process starts the web and API services only. Stop it with Ctrl+C. PostgreSQL and Redis bind to loopback on 55432 and 56379.

`npm run setup:local` copies [.env.example](.env.example) only if `.env` is absent. It creates environment-specific credentials, VAPID keys and test logins under the private, ignored `.local` directory. Existing files are preserved. Do not upload this directory, copy it to production, or publish the generated passwords. The application and migration owner use separate PostgreSQL roles. Only the one-shot provisioning script can create the private administrator through the setup process.

| Local account | Sign-in                   | Password                                     |
| ------------- | ------------------------- | -------------------------------------------- |
| Fan 1         | `fan-one@example.invalid` | Local `fan-one` entry in `.local/users.json` |
| Fan 2         | `fan-two@example.invalid` | Local `fan-two` entry in `.local/users.json` |
| Administrator | `admin@example.invalid`   | Private `admin` entry in the same file       |

A new fan can also register through the browser. Passwords must have 15–128 characters. Spaces are allowed. The server normalizes email case, hashes passwords with [Argon2id](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and stores only digests of random Bearer tokens. Sessions expire after 12 hours. Reloading clears the browser's in-memory token. Sign out explicitly to revoke a session.

## Project layout and build

Use the root package and lockfile for the API, browser and scripts. Paths below are relative to the repository root.

| Location                                     | Responsibility                                                                                                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `server/src/main.ts` and `server/src/app.ts` | Process lifecycle and Fastify assembly, including `GET /api/health`.                                                                                                                       |
| `server/src/` infrastructure                 | `config/` validates the environment, `database/` manages PostgreSQL, `middleware/` handles common request checks and `observability/` holds structured logging.                            |
| `server/src/modules/`                        | Existing account, match and prediction code. The push folder contains only the dependency declaration at this stage.                                                                       |
| `shared/`                                    | Public HTTP types and the three prediction labels. The independent examples in `tests/fixtures/` define expected behavior.                                                                 |
| `web/src/`                                   | `features/` holds the landing page and account panel. `components/ConnectionStatus.tsx` uses the HTTP client in `services/api.ts` to check service availability and retry after a failure. |
| `db/` and `scripts/`                         | Versioned SQL, the demo seed, one-shot setup commands and the local development launcher.                                                                                                  |

The [Tailwind 4.3.5 release](https://github.com/tailwindlabs/tailwindcss/releases/tag/v4.3.5) and [matching Vite plugin](https://raw.githubusercontent.com/tailwindlabs/tailwindcss/v4.3.5/packages/@tailwindcss-vite/package.json) are pinned in the root development dependencies. `npm ci` installs both. Vite uses the [official Tailwind integration](https://tailwindcss.com/docs/installation/using-vite) with `web/src/styles/tailwind.css` as the only stylesheet entry. Keep complete utility names in the React source.

`npm run build` compiles the API to `dist/server/src/main.js` and the one-shot scripts to `dist/scripts/`. Vite writes the client and its compiled stylesheet to `dist/web/`. Caddy serves only that web directory. The Docker image runs the compiled API as a non-root user.

## Local HTTPS and verification

After setup and provisioning, these checks run on the development database. They create synthetic users. Run them only against the local Day 1 stack, before adding real match data.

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
npm audit --audit-level=high
```

The [local HTTPS app](https://localhost:8443) uses Caddy's local CA. A browser without that CA in its trust store will report an untrusted issuer. Use Vite for interactive development. The curl command verifies this server against its own public CA certificate. Playwright permits the local certificate only in its disposable test contexts. Caddy routes to two independent API processes, and the health checks in the browser suite verify both instance IDs.

The [CI workflow](.github/workflows/ci.yml) builds and validates the project on Ubuntu. Its hosted run requires a push. The reference contract is in [tests/fixtures/contract.json](tests/fixtures/contract.json). Only the implemented HTTP surface is exercised as a public endpoint in this milestone.

| Method and path         | Body or authorization           | Successful result                   |
| ----------------------- | ------------------------------- | ----------------------------------- |
| `GET /api/health`       | Public                          | `{"status":"ok"}`                   |
| `POST /api/auth/signup` | JSON `{email,password,name}`    | `{token,user}` with role `fan`      |
| `POST /api/auth/login`  | JSON `{email,password}`         | `{token,user}` with the stored role |
| `POST /api/auth/logout` | `Authorization: Bearer <token>` | `{"status":"ok"}` and revocation    |

The returned user contains only `id,email,name,role`. Failures use `{error:{code,message}}` and an `X-Request-Id` header. Signup accepts ten attempts per IP per minute. Login limits are ten failures per normalized account and 60 per IP per ten minutes. A 429 includes `Retry-After`.

## Provider verification

The gated check uses [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) with strict structured output and [GPT-Transcribe](https://developers.openai.com/api/docs/guides/speech-to-text) with a synthetic WAV. No key is required for the local preflight. On macOS, create the input once. On another OS, place a synthetic WAV containing the same question at the same private path.

```sh
say -o .local/question.wav --data-format=LEI16@16000 'Who is the top scorer?'
npm run test:live
```

The default checks validate input configuration and audio locally. The two requests are skipped. Only after funding and permission are confirmed, provide `OPENAI_API_KEY_FILE` as a private file path, confirm project limits in the provider dashboard and explicitly opt in with `RUN_PROVIDER_CHECKS=yes npm run test:live`. That command sends a synthetic classification prompt and the WAV. Record latency, usage, rate-limit headers and the account quota without storing credentials. A passing preflight gives no evidence of paid model access.

## Day 1 evaluation ledger

On 21 December 2026 the reorganized local tree passed 5 unit, 11 integration, 4 contract, 24 Playwright and 1 offline provider check. These include regression checks of previously implemented Day 1 functionality. Two live provider checks were skipped. Chromium, Firefox, WebKit and an emulated Pixel 5 exercised the local HTTPS stack. The clean install, type checks, build, workflow lint and local certificate check passed. The dependency audit reported no vulnerabilities. Fresh and repeated migration runs on a separate PostgreSQL volume kept four migration records, 22 players, one active innings and one open over at sequence zero. The earlier isolated restore matched its recorded counts, sequence and migration checksums. There is no commit SHA yet.

Public repository visibility, portal access, hosting, firewall enforcement, DNS, publicly trusted HTTPS, hosted CI and provider access remain unverified. No paid resources were provisioned. The immediate external risks are host availability and model access, quota and latency.

| Area                             | Local status                                                                                                                         | Remaining evidence                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Auth and roles · 10              | A1 identity, authorization, role changes, disabled accounts, duplicate signup and logout. C1 health and auth subset.                 | Real admin simulation action on Day 2 and live verification. The admin-only guard is exercised on a test-only route. |
| Live feed and data model · 12    | Four migrations, two fictional elevens, active innings and an open first over. D1 independent scoring checks across 10,000 attempts. | Day 2 scheduler, persisted delivery sequence and replay.                                                             |
| Realtime · 20                    | Dependency checks for raw WebSocket upgrade and real Redis Pub/Sub.                                                                  | Match hub, replay and 50-client measurements.                                                                        |
| Predictions and leaderboard · 15 | Database uniqueness, exclusive row lock, bucket and points invariants.                                                               | Acceptance, settlement and public rankings.                                                                          |
| Fan chat · 10                    | Scheduled for Day 3.                                                                                                                 | Full live verification.                                                                                              |
| AI features · 18                 | Local input preflight only.                                                                                                          | Provider access, commentary and grounded answers.                                                                    |
| Engineering · 15                 | Responsive landing page, keyboard and health retry checks, type checks, unit, contract, SQL, browser and local TLS checks.           | Hosted CI, live results, complete documentation and genuine commits.                                                 |
| G1 and G2                        | Two HTTP processes exist.                                                                                                            | Redis-connected match hubs and AI summaries.                                                                         |
| Bonus · +30                      | Local dependency and key generation check only.                                                                                      | Wicket push, offline scorecard and voice Ask.                                                                        |

A score of `4.5` overs means 29 legal deliveries. A wide or no-ball adds an extra and starts the prediction lock without advancing the legal count. The reducer uses batting slots within the team. Runs and extras are credited separately. The three exact bucket labels are `0–5`, `6–10` and `11+`. An exact pick earns 10, either adjacent pick 3, and the remaining combination 0. An incomplete closing over is void under the selected convention. The match-row lock serializes changes, and a rollback restores the previous head. Reconnecting by the last applied contiguous sequence belongs to the next milestone.

The first lock probe used the database owner and missed a runtime permission error. [PostgreSQL locking reads](https://www.postgresql.org/docs/18/sql-select.html) require update permission on at least one column. After verifying the four migrations, the runner grants the application update access to `matches.next_due_at` only on that table. Integration tests verify locking, timeout, rollback and denial of direct sequence edits. Work inside the match transaction must be safe to rerun. Only confirmed serialization failures and deadlocks receive up to two retries.

## AI usage log

| Date        | Assistance                                                                                             | Verification and decision                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 21 Dec 2026 | Codex assisted with specification review, technical research, architecture and scheduling.             | Compared endpoint literals and evaluation allocations to the assigned brief. Kept the [earlier organizer cutoff](https://acciojob.com/aiopen/rules) for planning.                                                              |
| 21 Dec 2026 | Codex assisted with Day 1 scaffolding, implementation, browser checks, SQL checks and troubleshooting. | Checked exact npm versions, native builds and role isolation. Replaced a failed shell bootstrap with SQL, corrected a deprecated logger option and tested clean initialization. No deployed model result or commit is claimed. |
| 21 Dec 2026 | Codex helped reorganize the existing sources, integrate Tailwind and build the public landing page.    | Confirmed the new compiled paths, repeated setup on a fresh database and corrected header wrapping at 320 pixels. Checked navigation, keyboard focus and recovery after a failed health request in Playwright.                 |

Review the implementation, lockfile and selected paths before committing. Record corrections and resulting commit references. Preserve the original five-day sequence and distinguish local results from public verification.
