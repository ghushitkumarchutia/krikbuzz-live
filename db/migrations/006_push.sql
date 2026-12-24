GRANT SELECT ON summaries TO krikbuzz_api;
GRANT SELECT, INSERT ON summaries TO krikbuzz_worker;
GRANT INSERT ON jobs TO krikbuzz_worker;

CREATE OR REPLACE FUNCTION publish_revision(m text, event_type text, source text, body jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  head bigint;
  revision bigint;
BEGIN
  IF (session_user = 'krikbuzz_worker' AND event_type NOT IN ('commentary','summary'))
    OR (session_user = 'krikbuzz_api' AND event_type <> 'leaderboard') THEN
    RAISE EXCEPTION 'Invalid update';
  END IF;
  UPDATE matches SET last_rev = last_rev + 1 WHERE id = m
    RETURNING last_seq, last_rev INTO STRICT head, revision;
  INSERT INTO match_updates (match_id, rev, through_seq, type, source_key, payload)
    VALUES (m, revision, head, event_type, source, body);
  RETURN revision;
END
$$;

CREATE TABLE push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL REFERENCES matches,
  user_id uuid NOT NULL REFERENCES users,
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint)=32),
  endpoint text NOT NULL CHECK (length(endpoint) BETWEEN 12 AND 2048),
  p256dh text NOT NULL CHECK (length(p256dh)=87),
  auth text NOT NULL CHECK (length(auth)=22),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  enabled boolean NOT NULL DEFAULT true,
  UNIQUE(match_id,fingerprint)
);
CREATE INDEX active_devices ON push_subscriptions(match_id,created_at) WHERE enabled;
GRANT SELECT(id,match_id,user_id,fingerprint,enabled,created_at), INSERT, UPDATE(enabled,created_at,p256dh,auth) ON push_subscriptions TO krikbuzz_api;
GRANT SELECT, UPDATE(enabled) ON push_subscriptions TO krikbuzz_worker;
