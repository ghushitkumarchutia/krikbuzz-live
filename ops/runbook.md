# Day 1 deployment and restore runbook

Run commands from the repository root. Local checks cover the landing page, account access, the seeded `demo` match and two HTTP replicas behind Caddy. Day 1 has no delivery scheduler, live WebSocket hub or AI worker. Public deployment and off-host backups require separate authorization.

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
npm run db:migrate
npm run db:seed
npm run users:provision
```

For an existing installation, preserve `.env`, the private `.local/` directory and the Compose volumes. Start storage with `docker compose up -d --wait postgres redis`. If a credential file is missing, recover it before rerunning setup. Generating a new file cannot change a password stored in PostgreSQL. Never use `docker compose down -v` to troubleshoot access.

### Choose a startup mode

- **Development** — `npm run dev` starts Vite at [localhost:5173](http://localhost:5173) and one API on `127.0.0.1:3000`. Stop both with Ctrl+C. After a schema change, run `npm run db:migrate` and `npm run db:seed` before starting development.
- **Local HTTPS** — Run the following block after setup and whenever rebuilding the stack. The [Dockerfile](../Dockerfile) compiles the API and scripts. Both replicas run `dist/server/src/main.js`. The host build supplies `dist/web/`, the only directory Caddy serves. Compose reruns migrations and the idempotent seed with `node dist/scripts/migrate.js --seed`. Account provisioning is separate.

```sh
npm run build
docker compose up -d --build --wait
docker compose ps -a
```

Check that `migrate` exited with code 0 and `postgres`, `redis`, `api-a` and `api-b` are healthy. Expect `caddy` to be running. [Compose wait](https://docs.docker.com/reference/cli/docker/compose/up/) only checks running state for Caddy because it has no container health check. Use `docker compose stop` for a reversible shutdown.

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
- Public `/readyz` must return 404. [Caddy](Caddyfile) probes it privately on each replica. [API readiness](../server/src/app.ts) checks for `demo` and at least four migration records. The public health route and **Connected** indicator only confirm API reachability.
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

On a fresh Day 1 setup, expect four migrations, `demo` at innings 1 with sequence and revision 0, 11 players each for RIV and HIL, one active innings at 0/0, over 1 open, two fans and one admin. Test runs can increase the fan count. The migration runner verifies the checksums against the SQL files.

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

Follow the [deployment plan](../docs/Krikbuzz-Live-Development-Plan.md#13-live-infrastructure-observability-and-recovery). The [base Compose file](../compose.yaml) and [production override](compose.prod.yaml) define services and bindings. They do not create a host, configure DNS, run backups or deploy a release.

### Host and network

Confirm approval, budget, BLR1 capacity, hostname and alert mailbox. The planned baseline is an always-on DigitalOcean Droplet with 2 vCPU, 4 GiB RAM, at least 80 GiB SSD, patched Ubuntu 24.04 LTS x86-64, Docker Engine 29.10.2 and Compose 5.8.1. Enable time synchronization. Verify a second SSH key session before disabling password and direct root login.

Apply a [cloud firewall](https://docs.digitalocean.com/products/networking/firewalls/) to the host. [Docker can bypass host ufw rules](https://docs.docker.com/engine/network/packet-filtering-firewalls/). Check both IP families and retest SSH before closing the original connection.

| Traffic                | Policy                                                                         |
| ---------------------- | ------------------------------------------------------------------------------ |
| Inbound TCP 22         | Verified operator IP ranges only                                               |
| Inbound TCP 80 and 443 | Public IPv4 and configured IPv6 to Caddy                                       |
| Other inbound          | Deny, including 3000, 5432, 6379, 55432 and 56379                              |
| Outbound               | DNS, time synchronization, approved updates, registry, ACME and backup traffic |

Point the A record to the host. Publish AAAA only after testing IPv6 routing. Preserve `caddy_data` for certificates and `postgres_data` mounted at `/var/lib/postgresql` for PostgreSQL 18.

### Configuration and access

Use a private host file such as `/etc/krikbuzz/prod.env`. Set `SITE_HOST` to the hostname alone, `RELEASE_SHA` to the actual revision, `WEB_ROOT` to the absolute path of the matching built web directory and `SECRETS_DIR` to a protected absolute path outside the checkout. Clear conflicting [shell variables](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/) first. Never run `setup:local` on the host or copy development credentials.

Prepare all eight files under `SECRETS_DIR`. Restrict directory access to the operator and verify each mounted file is readable by its intended container user. Use independent, randomly generated passwords.

| Files                                             | Purpose                                                                                                                                                                                      |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pg-root`, `owner-password`, `api-password`       | PostgreSQL bootstrap for `postgres`, `krikbuzz_owner` and `krikbuzz_api` respectively                                                                                                        |
| `owner-docker-url`, `api-docker-url`              | Matching role URLs at `postgres:5432/krikbuzz`. Only the migration and provisioning jobs receive the owner URL.                                                                              |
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
2. **Verify which release will run.** The application services declare `build: .`. `RELEASE_SHA` labels logs and does not select an image. The Caddy [bind mount](https://docs.docker.com/engine/storage/bind-mounts/) points directly at `WEB_ROOT`. Changing its path requires recreating Caddy. The planned immutable image selection and atomic web switch still need implementation and verification before live rollout.
3. Start PostgreSQL and Redis and wait for both to be healthy. Run the `migrate` service once with its default `--seed` command and require exit code 0.
4. Before opening public access, provision two fans and one admin. Use a protected JSON array of three objects with `name`, `email`, `password` and `role`. Use distinct emails and passwords of 15–128 characters. Mount the file read-only for this [one-off Compose job](https://docs.docker.com/reference/cli/docker/compose/run/) and require exit code 0.

   ```sh
   test -s /etc/krikbuzz/provision-users.json &&
     krikbuzz_prod run --rm --no-deps -T \
       -e PROVISION_USERS_FILE=/run/secrets/provision_users \
       -v /etc/krikbuzz/provision-users.json:/run/secrets/provision_users:ro \
       migrate node dist/scripts/provision-users.js
   ```

5. Verify the database state. Start both replicas without rerunning the migration dependency, wait for readiness and then start Caddy. From a different network, check certificate trust without bypasses, network exposure, `/`, health, both request ID prefixes, private readiness isolation, fan and admin access and sign-out. Confirm the running revision in the API logs.
6. If the release fails, return to the previous compatible image and web assets. Keep the database history intact. Verify readiness, both match counters and the affected checks before reopening traffic.

## Off-host backups and recovery

- Schedule hourly PostgreSQL 18 custom dumps and matching manifests from the same exported snapshot. Use a dedicated backup role and [restic 0.20.0 command-aware backups](https://restic.readthedocs.io/en/stable/040_backup.html) with `--stdin-from-command` to a private [Spaces bucket](https://docs.digitalocean.com/products/spaces/reference/s3-compatibility/). Escrow the encryption password separately. Verify dump failures propagate and alert when the last successful backup is older than 90 minutes.
- Retain 24 hourly snapshots, seven daily snapshots and a protected submission snapshot through review. Run `restic check` and restore from the remote repository into an isolated environment before submission and weekly thereafter. Record elapsed recovery time.
- For a real incident, stop writes and preserve the damaged volume. Restore the latest verified data into an isolated cluster. Recreate the required roles first, then verify database access, schema grants, migration checksums and the backup manifest. Revoke recovered sessions before cutover.
- Compare sequence and revision with the last externally observed values. Reconcile any newer surviving records. If a gap remains, keep writes disabled, preserve evidence and report the loss. Never reuse an observed delivery ID for a different ball.
