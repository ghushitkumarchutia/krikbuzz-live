set -eu
umask 077
if [ "${1:-}" = "--stream" ]; then
  test ! -t 1
  docker compose exec -T --user postgres postgres sh -eu <<'SH'
umask 077
work=$(mktemp -d /tmp/krikbuzz-backup.XXXXXXXX)
cd "$work"
trap 'rm -f check.sql partial archive manifest; rmdir "$work"' EXIT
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
psql -XqAt -v ON_ERROR_STOP=1 -d krikbuzz > manifest <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL ROLE krikbuzz_backup;
SELECT pg_export_snapshot() AS snap \gset
\setenv SNAPSHOT :snap
\! pg_dump --role=krikbuzz_backup -Fc -d krikbuzz --snapshot="$SNAPSHOT" -f partial && mv partial archive
\i check.sql
COMMIT;
SQL
pg_restore --list archive > /dev/null
tar -cf - archive manifest check.sql
SH
  exit 0
fi
test -n "${RESTIC_REPOSITORY:-}"
test -s "${RESTIC_PASSWORD_FILE:-}"
restic backup --tag hourly --stdin-filename krikbuzz.tar --stdin-from-command -- sh "$0" --stream
if [ -n "${BACKUP_STAMP:-}" ]; then
  touch "$BACKUP_STAMP"
fi
