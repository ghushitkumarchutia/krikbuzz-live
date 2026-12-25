# Deployment and restore runbook

Run commands from the repository root. The local stack has two API and WebSocket instances, a continuous `demo` simulator and a separate worker for commentary, summaries and wicket alerts. PostgreSQL owns the scores, picks, jobs and replay history. Redis carries wakeups. Keep `INTERACTIVE_AI_ENABLED=false` and `COMMENTARY_ENABLED=false` for local checks without funded provider access. Public deployment and off-host backups require separate authorization.

## Start or recover locally

Use the [README prerequisites](../README.md#local-setup) and a local Docker context. Clear any exported production settings first. Stop on the first failed command.

### First setup

On a clean checkout with new volumes, install the pinned Node version and dependencies, initialize PostgreSQL and Redis, then provision the three local accounts.

```sh
nvm install
nvm use
npm ci
npm run setup:local
docker compose up -d --wait postgres redis
npm run db:worker
npm run db:migrate
npm run db:seed
npm run users:provision
npm run users:provision -- --public-fans
```

For an existing installation, preserve `.env`, the private `.local/` directory and the Compose volumes. Start storage with `docker compose up -d --wait postgres redis`. If a credential file is missing, recover it before rerunning setup. Generating a new file cannot change a password stored in PostgreSQL. After restoring any missing credentials, run `npm run setup:local` to add the new worker files, bring up storage, and run `npm run db:worker`, `npm run db:migrate` and `npm run db:seed`. Never use `docker compose down -v` to troubleshoot access.

### Choose a startup mode

- **Development** — `npm run dev` starts Vite at [localhost:5173](http://localhost:5173) and one API on `127.0.0.1:3000` plus the worker. Stop both with Ctrl+C. After a schema change, run `npm run db:migrate` and `npm run db:seed` before starting development.
- **Local HTTPS** — Run the following block after setup and whenever rebuilding the stack. The [Dockerfile](../Dockerfile) compiles the API and scripts. Both replicas run `dist/server/src/main.js`. The host build supplies `dist/web/`, the only directory Caddy serves. Compose reruns migrations and the idempotent seed with `node dist/scripts/migrate.js --seed`. Account provisioning is separate.

```sh
npm run build
docker compose up -d --build --wait
docker compose ps -a
```

Check that `migrate` exited with code 0 and `postgres`, `redis`, `api-a` and `api-b` are healthy. Expect `caddy` and `worker` to be running. Check `docker compose logs --tail 10 worker` for dispatch status. A disabled worker keeps commentary outstanding. [Compose wait](https://docs.docker.com/reference/cli/docker/compose/up/) only checks running state for Caddy because it has no container health check. Use `docker compose stop` for a reversible shutdown.

## Verify local HTTPS and data

Copy only the local CA's public certificate. Keep its private key inside Caddy's data volume. Use the certificate with curl and leave system trust settings unchanged.

```sh
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt .local/caddy-root.crt
curl -fsS --cacert .local/caddy-root.crt https://localhost:8443/ -o /dev/null
for attempt in 1 2 3 4; do
  curl -fsS --cacert .local/caddy-root.crt -i https://localhost:8443/api/health
  printf '\n'
done
curl -sS --cacert .local/caddy-root.crt -o /dev/null -w '%{http_code}\n' https://localhost:8443/readyz
```

- `/` should load. Each health request should return HTTP 200 and exactly `{"status":"ok"}`. Look for both `api-a-` and `api-b-` prefixes in `X-Request-Id` across requests.
- Public `/readyz` must return 404. [Caddy](Caddyfile) probes it privately on each replica. [API readiness](../server/src/app.ts) checks for `demo` and the applied `006_push.sql` migration. The public health route and **Connected** indicator only confirm API reachability.
- Use the [local browser checks](../README.md#local-https-and-verification) to verify the styled landing page, status retry, account forms, fan signup, admin login and sign-out. The tests create synthetic accounts. Run them only on local test data.

Inspect the database without printing credentials or personal details.

```sh
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d krikbuzz <<'SQL'
SELECT version, checksum FROM schema_migrations ORDER BY version;
SELECT id, current_innings, last_seq, last_rev FROM matches WHERE id = 'demo';
SELECT team, count(*) FROM players WHERE match_id = 'demo' GROUP BY team;
SELECT innings, status, runs, wickets FROM innings WHERE match_id = 'demo';
SELECT innings, over_no, state FROM overs WHERE match_id = 'demo';
SELECT role, count(*) FROM users WHERE NOT disabled GROUP BY role;
SQL
```

Expect seven migrations, 11 players each for RIV and HIL, one active innings, one open target and at least two fans and one administrator. Before the first scheduler starts, `demo` is at 0/0 in innings 1. After startup both replicas contend for the next delivery even without viewers. Every 2.4 seconds a new attempt becomes due. Do not reset the match to reproduce the initial state.

Run `npm run verify:ledger` to replay persisted outcomes, compare scores and aggregate points, and count missing commentary work. Confirm all application roles use different credentials. Run `docker compose exec -T api-a node -e "fetch('http://127.0.0.1:3000/internal/metrics').then(r=>r.json()).then(console.log)"` for each API, substituting `api-b` on the second call. With viewers on both instances, expect rising Redis notices, successful sends and few poll repairs. `/internal/metrics` must return 404 publicly.

Use `TARGET_ORIGIN=https://localhost:8443 NODE_EXTRA_CA_CERTS="$PWD/.local/caddy-root.crt" npm run probe` for a health and delivery check. Schedule the same command against the trusted production origin without the local CA. Route nonzero exits to the operator. Set `BACKUP_STAMP` to the backup success marker and `DISK_PATH` to the monitored host storage path for backup-age and disk alerts.

## Troubleshoot

Check `docker compose ps -a` and `docker compose logs --tail 50 migrate api-a api-b caddy`. Match the instance prefix and request ID to the API log's release, route, status and duration. Keep raw logs, tokens, connection URLs and account files private.

| Symptom                                 | Action                                                                                                                                                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL is healthy but accounts fail | Check the role, database and mounted URL file for the affected process. [Bootstrap SQL](init-db.sql) runs only on an empty cluster. Check existing roles and grants before repairing an interrupted initialization.     |
| Migration fails or a checksum differs   | Restore the exact applied SQL from the recorded revision. Make further changes in a new migration. Never edit the checksum ledger to bypass a failure.                                                                  |
| Provisioning conflicts                  | Check the three distinct emails, roles, disabled state and original private password file. Provisioning checks existing credentials and cannot reset them.                                                              |
| Redis authentication fails              | Check that the health check and runtime URL use the password for the `krikbuzz` ACL user. Verify the ACL allows the `krikbuzz:*` channels. Arbitrary key reads are denied.                                              |
| 403 on browser requests                 | Use exactly `http://localhost:5173` for Vite or `https://localhost:8443` for Caddy. Check `PUBLIC_ORIGIN` before changing proxy settings.                                                                               |
| 429 or 503                              | Respect `Retry-After` when present. Check failed-login counters, password hashing capacity, database connectivity and replica health. Verify an uncertain signup by attempting login before resubmitting.               |
| TLS failure, 502 or missing assets      | Check hostname and CA, both replicas, `dist/web/index.html` and its hashed assets. Run `docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile`. Rebuild the API and browser from the same revision. |

### Live feed and commentary incidents

- On a generation gap over three seconds, inspect scheduler warnings, database time, lock waits and storage before restarting an API. Recover a missing revision or delivery from the authoritative history. Never skip a hole or reuse a number.
- If Redis is down, verify both hubs still deliver with rising poll repairs. Recover the subscriber, then check that Redis counters increase again. A client moving to another hub must resume from its last applied cursors.
- If commentary age exceeds 30 seconds, check worker logs, outstanding jobs and provider quota. On configuration errors fix credentials or model availability before restarting. After addressing a persistent failure, requeue only reviewed `parked` commentary keys in bounded batches with `attempts=0`, `state='pending'`, `available_at=now()` and cleared `error_code`. Verify completed lines against the ledger. Keep summary jobs pending. Expired wicket work must stay expired.

### Chat, Ask and commentary recovery

- On 429 inspect `Retry-After`. Five accepted or reserved messages occupy a rolling ten-second window for each fan and match. Failed or blocked sends have a separate minute budget. A 422 never creates a chat record. For ambiguous delivery, retry with the original key and identical body.
- On 503 check mounted key access, project quota and safe provider error codes. A pending reservation expires in ten seconds. Do not approve text manually or substitute a guessed answer. A 200 data refusal differs from an outage.
- Inspect `npm run verify:ledger` for unresolved counts and the oldest ten sequence IDs. `npm run reconcile:commentary -- missing` restores up to 100 absent jobs using the API role. `npm run reconcile:commentary -- transient` returns up to 25 eligible parked jobs to the queue using the worker role. Use the corresponding compiled script in each container. A record marked done without a result needs investigation before any repair.
- After fixing credentials or validating a prompt correction, use `REVIEWED_COMMENTARY=yes npm run reconcile:commentary -- configuration` or the same command with `invalid_output`. Confirm provider funding before reactivating paid dispatch. Check the resulting lines and revisions with `npm run verify:ledger -- --commentary` after drain. The disabled profile accumulates outstanding work by design.

### Summaries and offline recovery

Run `npm run verify:ledger` against the local database to compare deliveries, jobs, results and revisions. A zero missing count includes pending jobs. Require `npm run verify:ledger -- --summaries --commentary` to pass on a consistent snapshot of the completed evaluation interval before claiming full coverage. A continuous feed can have just-queued results. Check the oldest pending item and repeat against a fixed cutoff.

The worker restores absent summary jobs for closed demo innings in batches of 100. Run `npm run reconcile:commentary -- missing --summary` to trigger a pass manually. Inspect any summary over 60 seconds old and any parked job. Check quota, key, model, format and validated facts before retrying. After correcting the cause and waiting for the cooldown, run `REVIEWED_COMMENTARY=yes npm run reconcile:commentary -- invalid_output --summary` or use `configuration`. Recreate the worker after a configuration failure. Verify exactly one row and one update for that innings.

For an offline failure check the HTTPS chain, root worker registration, active version, cached root HTML, hashed CSS and JS, manifest and icons. Vite development does not install the worker. Close all installed windows after an upgrade to let the waiting version activate. Check IndexedDB `krikbuzz-public/cards/demo` for the public score, sequence and timestamp. Storage eviction requires one online visit. Never clear data as a first recovery step. Confirm the first reconnect requests the saved `since` and `updatesSince` cursors.

### Wickets and voice

Leave `VAPID_SUBJECT` blank during isolated testing. For a live origin set a monitored `mailto:` contact and explicit comma-separated `PUSH_ORIGINS` from [.env.example](../.env.example) only for tested services. Provide the stable public key via its mounted file or matching `VAPID_PUBLIC_KEY`. Check `GET /api/push-config` returns that public key. Restrict worker egress to validated public destinations. Do not log subscription bodies, URLs or keys. Treat backups as containing secrets. Do not rotate signing keys during a rollout. A lost pair requires re-subscription.

Use a normal browser profile or an installed iOS Home Screen app. Sign in as a fan, enable **Notify me of wickets**, background the app and compare the displayed sequence and score against the ball ledger. Tap to return to the match, then turn alerts off and observe the next wicket. Browser site settings reset a denied permission. Inspect safe worker status codes. A 2xx records service acceptance only. 404 and 410 disable a device. Status zero means expired or revoked. Check clock skew and DNS before retrying transient failures. Never resend a stale wicket.

Voice requires HTTPS, a fan session, a recording-capable browser and `OPENAI_STT_MODEL=gpt-transcribe`. Permit microphone access only after tapping **Record question**. Test Stop, Cancel, tab hiding, denial and silence. Compare a spoken supported question with the editable text before submitting, then verify the answer against the captured match. For 413 shorten the recording, for 415 check the container, for 422 retry speech, for 429 respect Retry-After, and for 503 verify the key and provider status. Keep typed Ask available. Never attach recordings or private transcripts to tickets.

## Rehearse a local database restore

Use only the local PostgreSQL 18 service with synthetic data and room for the dump and restored copy. Run the whole block together. It uses a private temporary directory in the container. It reads `krikbuzz` and restores into a newly created database with public access revoked. [Roles belong to the cluster](https://www.postgresql.org/docs/18/database-roles.html), so this local rehearsal reuses the existing roles.

The read-only transaction keeps the [exported snapshot](https://www.postgresql.org/docs/18/functions-admin.html#FUNCTIONS-SNAPSHOT-SYNCHRONIZATION) open until [pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) finishes. Only a successful dump becomes `archive`. [pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html) restores in a single transaction and stops on error.

```sh
docker compose exec -T --user postgres postgres sh -eu <<'SH'
umask 077
work=$(mktemp -d /tmp/krikbuzz-check.XXXXXXXX)
cd "$work"
trap 'rm -f check.sql partial archive expected actual; rmdir "$work"' EXIT

cat > check.sql <<'SQL'
SELECT version, checksum FROM schema_migrations ORDER BY version;
SELECT role, count(*) FROM users GROUP BY role ORDER BY role;
TABLE matches ORDER BY id;
TABLE players ORDER BY match_id, player_id;
TABLE innings ORDER BY match_id, innings;
TABLE overs ORDER BY match_id, innings, over_no;
SELECT match_id, count(*), max(seq) FROM balls GROUP BY match_id ORDER BY match_id;
SELECT match_id, count(*), max(rev) FROM match_updates GROUP BY match_id ORDER BY match_id;
SELECT match_id, count(*), sum(points) FROM predictions GROUP BY match_id ORDER BY match_id;
TABLE standings ORDER BY match_id, user_id;
SELECT match_id, kind, source_key, state FROM jobs ORDER BY match_id, kind, source_key;
SELECT match_id, count(*), max(ball_seq) FROM commentaries GROUP BY match_id ORDER BY match_id;
SELECT match_id, count(*), max(innings) FROM summaries GROUP BY match_id ORDER BY match_id;
SELECT match_id, count(*), max(rev) FROM chat_messages GROUP BY match_id ORDER BY match_id;
SELECT match_id, enabled, count(*) FROM push_subscriptions GROUP BY match_id,enabled ORDER BY match_id,enabled;
SELECT match_id, sum(hashtextextended(to_jsonb(b)::text,0)) FROM balls b GROUP BY match_id ORDER BY match_id;
SELECT match_id, sum(hashtextextended(to_jsonb(u)::text,0)) FROM match_updates u GROUP BY match_id ORDER BY match_id;
SQL

psql -XqAt -v ON_ERROR_STOP=1 -d krikbuzz > expected <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snap \gset
\setenv SNAPSHOT :snap
\! pg_dump -Fc -d krikbuzz --snapshot="$SNAPSHOT" -f partial && mv partial archive
\i check.sql
COMMIT;
SQL

pg_restore --list archive > /dev/null
(
  target="krikbuzz_check_$(date +%s)_$$"
  createdb -T template0 "$target" || exit 1
  trap 'dropdb "$target"' EXIT
  psql -Xq -v ON_ERROR_STOP=1 -d postgres -c "REVOKE ALL ON DATABASE $target FROM PUBLIC"
  pg_restore --single-transaction -d "$target" archive
  psql -XqAt -v ON_ERROR_STOP=1 -d "$target" -f check.sql > actual
  cmp expected actual
)
echo 'Restore and snapshot comparison passed'
SH
```

Require exit code 0 and `Restore and snapshot comparison passed`. A mismatch fails the drill. The exit handlers remove the scratch database and temporary files. After an interruption, verify ownership of any leftover scratch resources before cleanup. Never point a restore at the serving database. This rehearsal leaves no retained backup.

## Prepare an authorized production release

Follow section 13 of the development plan. The [base Compose file](../compose.yaml) and [production override](compose.prod.yaml) define services and bindings. They do not create a host, configure DNS, run backups or deploy a release.

### Host and network

Confirm approval, budget, BLR1 capacity, hostname and alert mailbox. The planned baseline is an always-on DigitalOcean Droplet with 2 vCPU, 4 GiB RAM, at least 80 GiB SSD, patched Ubuntu 24.04 LTS x86-64, Docker Engine 29.10.2 and Compose 5.8.1. Enable time synchronization. Verify a second SSH key session before disabling password and direct root login.

Apply a [cloud firewall](https://docs.digitalocean.com/products/networking/firewalls/) to the host. [Docker can bypass host ufw rules](https://docs.docker.com/engine/network/packet-filtering-firewalls/). Check both IP families and retest SSH before closing the original connection.

| Traffic                | Policy                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inbound TCP 22         | Verified operator IP ranges only                                                                                                                              |
| Inbound TCP 80 and 443 | Public IPv4 and configured IPv6 to Caddy                                                                                                                      |
| Other inbound          | Deny, including 3000, 5432, 6379, 55432 and 56379                                                                                                             |
| Outbound               | DNS, time synchronization, approved updates, registry, ACME, backups and authorized provider requests from API and worker, approved push services from worker |

Point the A record to the host. Publish AAAA only after testing IPv6 routing. Preserve `caddy_data` for certificates and `postgres_data` mounted at `/var/lib/postgresql` for PostgreSQL 18.

### Configuration and access

Use a private host file such as `/etc/krikbuzz/prod.env`. Set `SITE_HOST` to the hostname alone, `RELEASE_SHA` to the actual revision, `WEB_ROOT` to the absolute path of the persistent public release directory (for example `/srv/krikbuzz/web`) and `SECRETS_DIR` to a protected absolute path outside the checkout. Clear conflicting [shell variables](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/) first. Never run `setup:local` on the host or copy development credentials.

Prepare the twelve files below under `SECRETS_DIR` and provide a separate private file at `OPENAI_API_KEY_FILE` for authorized text and audio requests. Enable `INTERACTIVE_AI_ENABLED=true` for Chat, Ask and voice and `COMMENTARY_ENABLED=true` for commentary and summaries only on the authorized host with model access and budget confirmed. Restrict directory access to the operator and verify each mounted file is readable by its intended container user. Use independent, randomly generated passwords.

| Files                                             | Purpose                                                                                                                                                                                      |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pg-root`, `owner-password`, `api-password`       | PostgreSQL bootstrap for `postgres`, `krikbuzz_owner` and `krikbuzz_api` respectively                                                                                                        |
| `owner-docker-url`, `api-docker-url`              | Matching role URLs at `postgres:5432/krikbuzz`. Only the migration and provisioning jobs receive the owner URL.                                                                              |
| `worker-password`, `worker-docker-url`            | Restricted `krikbuzz_worker` role and connection at `postgres:5432/krikbuzz`. Run [worker and backup bootstrap](init-worker.sql) once on an existing cluster before migration.               |
| `vapid-public`, `vapid-private`                   | Stable URL-safe key pair from `generateVAPIDKeys()` in web-push 4. Set `VAPID_PRIVATE_KEY_FILE` to the private file’s absolute path. Grant only the worker access to that mount.             |
| `redis.acl`, `redis-password`, `redis-docker-url` | Disable the default user. Match the `krikbuzz` user's password and URL at `redis:6379`. Limit the ACL to the commands and `krikbuzz:*` channels in [local setup](../scripts/setup-local.ts). |

Keep one Compose project name across releases so the persistent volumes stay attached. Use the existing name when recovering a host. For a fresh deployment, the following example checks the merged configuration.

```sh
krikbuzz_prod() {
  docker compose --project-name krikbuzz-prod --env-file /etc/krikbuzz/prod.env \
    -f compose.yaml -f ops/compose.prod.yaml "$@"
}
krikbuzz_prod config --quiet
```

Inspect `krikbuzz_prod config` privately. Require only Caddy TCP 80/443 published, `data.internal: true`, both API origins set to `https://<hostname>`, the expected release and secret paths, and a read-only `/srv`. A syntax check alone can pass with local defaults.

### Release and rollback

1. Build on Linux from a passing commit. Test Argon2 password hashing and verification in the target image. Transfer the verified image and matching `dist/web/` contents securely. Retain the prior release and verify a backup before changing an existing database.
2. **Verify the artifact.** Build once with `docker build -t "krikbuzz-live:$(git rev-parse HEAD)" .` in the clean passing checkout. Export with `docker image save` and transfer the image, web bundle and checksums over authenticated SSH. Verify the checksums before loading. Set the same full commit ID as `RELEASE_SHA` in the protected environment and in the release shell. Compare `docker image inspect --format '{{.Id}}' "krikbuzz-live:$RELEASE_SHA"` to the recorded build ID. Refuse a mismatch or a reused tag with different contents. The production override removes local builds and disables pulls for the four application processes. Retain the previous image and web directory.
3. On first installation, run `krikbuzz_prod up -d --wait postgres redis`. On upgrade, check both services are healthy without restarting them. Use only schema changes compatible with the prior image. Run `krikbuzz_prod run --rm --no-deps -T migrate` once with its default `--seed` command and require exit code 0.
4. Before opening public access, provision the private test users and administrator, then the two public demonstration fans in the README. Keep the private identities separate from the public ones. Stop on any conflict. Use a protected JSON array of three objects with `name`, `email`, `password` and `role`. Use distinct emails and passwords of 15–128 characters. Mount the file read-only for this [one-off Compose job](https://docs.docker.com/reference/cli/docker/compose/run/) and require exit code 0.

   ```sh
   test -s /etc/krikbuzz/provision-users.json &&
     krikbuzz_prod run --rm --no-deps -T \
       -e PROVISION_USERS_FILE=/run/secrets/provision_users \
       -v /etc/krikbuzz/provision-users.json:/run/secrets/provision_users:ro \
       migrate node dist/scripts/provision-users.js &&
     krikbuzz_prod run --rm --no-deps -T migrate node dist/scripts/provision-users.js --public-fans
   ```

5. Compare heads with the last observed values. Replace one API at a time using `krikbuzz_prod up -d --no-build --no-deps --wait api-a`. Verify readiness and the release in private metrics. Wait for Caddy to mark it healthy and observe a new delivery before repeating for `api-b`, then `worker`. Confirm the worker is running and jobs advance. A whole-stack stop interrupts the simulator. Treat any resulting gap as downtime.
6. **Switch the web release.** Set the shell’s `WEB_ROOT` to the same absolute path as the host file. Put the verified contents of `dist/web/` into a new directory named `$WEB_ROOT/$RELEASE_SHA`. Keep private data outside this tree. Caddy mounts the parent read-only. [Its configured site root](https://caddyserver.com/docs/caddyfile/concepts#environment-variables) resolves through the relative `current` symlink. The separate immutable asset path also serves older open tabs. Run on the Linux host with one release operator at a time.

   ```sh
   (
     set -eu
     cd "${WEB_ROOT:?}"
     printf '%s\n' "${RELEASE_SHA:?}" | grep -Eq '^[0-9a-f]{40}$'
     test -s "$RELEASE_SHA/index.html"
     test -s "$RELEASE_SHA/manifest.webmanifest"
     test -s "$RELEASE_SHA/sw.js"
     mkdir -p assets
     for asset in "$RELEASE_SHA"/assets/*; do
       target="assets/${asset##*/}"
       if test -e "$target"; then cmp "$asset" "$target"; else cp "$asset" "$target"; fi
     done
     ln -s "$RELEASE_SHA" current.new
     mv -Tf current.new current
   )
   ```

   On first installation start Caddy with `krikbuzz_prod up -d --no-deps --wait caddy`. For a proxy configuration change, validate and reload the matching Caddyfile. Check the running mount after replacing a bind-mounted file. Compare the served index, worker and asset hashes with the package before opening traffic.

7. Verify certificate trust from another network, ports, anonymous landing, the exact health body, both request ID prefixes, blocked private routes, user roles and revocation. Check that the worker, both private metrics endpoints and image IDs match the release. Run the [release checklist](../docs/submission.md) on this exact origin.
8. On regression, switch the site back with the verified previous revision and repeat the one-at-a-time service update using its protected release settings. Retain the current database and volumes. Confirm delivery and revision continuity, replay and affected features. Preserve incident times, ID comparisons and any latency failures.

### Overnight observation

Use an independent synchronized machine on the authorized network. Set `TARGET_ORIGIN` to the exact HTTPS origin and run `npm run probe` once per minute through the operator’s scheduler. Require a nonzero exit or a missing check for two intervals to raise an alert through the approved on-call channel. Record UTC, release ID, generation age, maximum gap and check duration. Validate an alert using an isolated failed check and verify recovery before relying on the schedule. Leave TLS verification enabled. Never install the local CA on the public observer.

On the host, supply `DISK_PATH` and `BACKUP_STAMP` for the same probe, pointing at the data volume and the last successful backup marker. Investigate disk use over 75%, a backup older than 90 minutes, stalled heads, repeated 5xx responses, provider errors and overdue jobs. Check both private `/internal/metrics` responses for the expected release and both hub identities. A successful HTTP health check alone does not prove live delivery. Repeat the independent 50-client test on the exact candidate after material deployment changes. Preserve the maximum receipt latency, SQL comparison, probe region and any gaps. Review provider budget and daily forecast with the operator.

## Encrypted backups and recovery

[The backup command](backup.sh) uses PostgreSQL's restricted `krikbuzz_backup` role and an exported snapshot to capture a custom dump, manifest and comparison query in one archive. Use a dedicated initialized restic repository. Pass `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE` and `BACKUP_STAMP` through protected host settings. The password belongs outside the repository. Run `sh ops/backup.sh` from the project root. Check `restic snapshots` and `restic check`. Verify a failed command leaves the marker unchanged.

On the approved host, install the [service](krikbuzz-backup.service) and [timer](krikbuzz-backup.timer). Configure `/etc/krikbuzz/backup.env` with those settings, bucket credentials, `COMPOSE_PROJECT_NAME`, `COMPOSE_ENV_FILES` and `COMPOSE_FILE=compose.yaml:ops/compose.prod.yaml`. Confirm the service working directory matches the deployment. Test a one-shot run, then enable the timer and check the next scheduled run. Review `restic forget --keep-hourly 24 --keep-daily 7 --keep-tag submission --dry-run` before applying retention to the dedicated repository. Tag the submission snapshot and retain it through review.

To check a trusted snapshot, extract `restic dump <snapshot-id> /krikbuzz.tar` into a new private directory. Review `check.sql`, restore `archive` in a single transaction to a newly created isolated database, then compare the output of `psql -XqAt -v ON_ERROR_STOP=1 -f check.sql` on that database with `manifest`. Keep all restore files private and remove the disposable copy after verification.

- Use [restic 0.20.0 command-aware backups](https://restic.readthedocs.io/en/stable/040_backup.html) with `--stdin-from-command` to a private [Spaces bucket](https://docs.digitalocean.com/products/spaces/reference/s3-compatibility/). Escrow the encryption password separately. Verify dump failures propagate and alert when the last successful backup is older than 90 minutes.
- Retain 24 hourly snapshots, seven daily snapshots and a protected submission snapshot through review. Run `restic check` and restore from the remote repository into an isolated environment before submission and weekly thereafter. Record elapsed recovery time.
- For a real incident, stop writes and preserve the damaged volume. Restore the latest verified data into an isolated cluster. Recreate the required roles first, then verify database access, schema grants, migration checksums and the backup manifest. Revoke recovered sessions before cutover.
- Compare sequence and revision with the last externally observed values. Reconcile any newer surviving records. If a gap remains, keep writes disabled, preserve evidence and report the loss. Never reuse an observed delivery ID for a different ball.
