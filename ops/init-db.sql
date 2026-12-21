BEGIN;
DO $roles$
BEGIN
  EXECUTE format('CREATE ROLE krikbuzz_owner LOGIN PASSWORD %L',
    rtrim(pg_read_file('/run/secrets/owner_password'), E'\r\n'));
  EXECUTE format('CREATE ROLE krikbuzz_api LOGIN PASSWORD %L',
    rtrim(pg_read_file('/run/secrets/api_password'), E'\r\n'));
END
$roles$;
REVOKE ALL ON DATABASE krikbuzz FROM PUBLIC;
GRANT CONNECT ON DATABASE krikbuzz TO krikbuzz_owner, krikbuzz_api;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO krikbuzz_owner;
GRANT USAGE ON SCHEMA public TO krikbuzz_api;
COMMIT;
