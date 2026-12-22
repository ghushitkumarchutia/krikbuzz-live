BEGIN;
DO $worker$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='krikbuzz_worker') THEN
    EXECUTE format('CREATE ROLE krikbuzz_worker LOGIN PASSWORD %L',
      rtrim(pg_read_file('/run/secrets/worker_password'), E'\r\n'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='krikbuzz_backup') THEN
    CREATE ROLE krikbuzz_backup NOLOGIN;
  END IF;
END
$worker$;
GRANT CONNECT ON DATABASE krikbuzz TO krikbuzz_backup;
GRANT USAGE ON SCHEMA public TO krikbuzz_backup;
GRANT CONNECT ON DATABASE krikbuzz TO krikbuzz_worker;
GRANT USAGE ON SCHEMA public TO krikbuzz_worker;
COMMIT;
