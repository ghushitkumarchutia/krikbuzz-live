ALTER TABLE balls ADD COLUMN actor_id uuid REFERENCES users;
CREATE INDEX jobs_closed ON jobs(available_at) WHERE state = 'done';

GRANT INSERT ON balls, innings, overs, jobs TO krikbuzz_api;
GRANT UPDATE (status,target,runs,wickets,legal_balls,extras,striker,non_striker,
  next_batter,first_seq,last_seq) ON innings TO krikbuzz_api;
GRANT UPDATE (state,first_seq,last_seq,legal_balls,runs) ON overs TO krikbuzz_api;
GRANT SELECT, INSERT, DELETE ON request_keys TO krikbuzz_api;
GRANT SELECT, INSERT, UPDATE(state,points) ON predictions TO krikbuzz_api;
GRANT SELECT, INSERT, UPDATE(points) ON standings TO krikbuzz_api;
GRANT SELECT ON commentaries, match_updates TO krikbuzz_api;
GRANT SELECT (match_id,kind,source_key,state) ON jobs TO krikbuzz_api;

GRANT SELECT ON matches, balls, players, innings, commentaries, jobs TO krikbuzz_worker;
GRANT UPDATE(last_rev) ON matches TO krikbuzz_worker;
GRANT INSERT ON commentaries TO krikbuzz_worker;
GRANT UPDATE, DELETE ON jobs TO krikbuzz_worker;

CREATE FUNCTION advance_delivery(m text, n bigint, active integer, deadline timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE matches SET last_seq = n, current_innings = active, next_due_at = deadline
  WHERE id = m AND last_seq = n - 1
    AND EXISTS (SELECT FROM balls WHERE match_id = m AND seq = n)
    AND EXISTS (SELECT FROM innings WHERE match_id = m AND innings = active AND status = 'active');
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery conflict'; END IF;
END
$$;
REVOKE ALL ON FUNCTION advance_delivery FROM PUBLIC;
GRANT EXECUTE ON FUNCTION advance_delivery TO krikbuzz_api;

CREATE FUNCTION publish_revision(m text, event_type text, source text, body jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  head bigint;
  revision bigint;
BEGIN
  IF (session_user = 'krikbuzz_worker' AND event_type <> 'commentary')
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
REVOKE ALL ON FUNCTION publish_revision FROM PUBLIC;
GRANT EXECUTE ON FUNCTION publish_revision TO krikbuzz_api, krikbuzz_worker;
