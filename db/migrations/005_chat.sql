CREATE TABLE chat_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  match_id text NOT NULL REFERENCES matches,
  request_key text CHECK (length(request_key) BETWEEN 1 AND 128),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '10 seconds',
  UNIQUE (user_id, match_id, request_key)
);
CREATE INDEX chat_reservations_fan ON chat_reservations(user_id, match_id, expires_at);
CREATE INDEX chat_reservations_expiry ON chat_reservations(expires_at);

CREATE TABLE chat_messages (
  match_id text NOT NULL REFERENCES matches,
  id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 500 AND length(btrim(body)) > 0),
  accepted_at timestamptz NOT NULL,
  rev bigint NOT NULL,
  PRIMARY KEY (match_id, id),
  UNIQUE (match_id, rev),
  FOREIGN KEY (match_id, rev) REFERENCES match_updates(match_id, rev)
);
CREATE INDEX chat_messages_fan ON chat_messages(match_id, user_id, accepted_at);

GRANT SELECT, INSERT, DELETE ON chat_reservations TO krikbuzz_api;
GRANT SELECT ON chat_messages TO krikbuzz_api;

CREATE FUNCTION lock_chat_fan(actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM users WHERE id=actor AND role='fan' AND NOT disabled FOR NO KEY UPDATE;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION lock_chat_fan FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lock_chat_fan TO krikbuzz_api;

CREATE FUNCTION commit_chat(m text, actor uuid, token bytea, ticket uuid, message_text text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  accepted timestamptz;
  head bigint;
  revision bigint;
  message jsonb;
BEGIN
  IF NOT lock_chat_fan(actor) THEN RETURN NULL; END IF;
  PERFORM 1 FROM sessions WHERE user_id=actor AND token_digest=token
    AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT last_seq, last_rev+1 INTO STRICT head, revision FROM matches WHERE id=m FOR UPDATE;
  accepted := clock_timestamp();
  IF NOT EXISTS (SELECT FROM sessions WHERE token_digest=token AND expires_at>accepted)
    THEN RETURN NULL;
  END IF;
  DELETE FROM chat_reservations WHERE id=ticket AND user_id=actor AND match_id=m AND expires_at>accepted;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expired chat reservation' USING ERRCODE='P0503'; END IF;
  SELECT jsonb_build_object('id',ticket,'userId',actor,'name',name,'text',message_text,
    'sentAtMs',floor(extract(epoch FROM accepted)*1000)::bigint,'rev',revision)
    INTO STRICT message FROM users WHERE id=actor;
  UPDATE matches SET last_rev=revision WHERE id=m;
  INSERT INTO match_updates(match_id,rev,through_seq,type,source_key,payload)
    VALUES(m,revision,head,'chat',ticket::text,message);
  INSERT INTO chat_messages(match_id,id,user_id,body,accepted_at,rev)
    VALUES(m,ticket,actor,message_text,accepted,revision);
  RETURN jsonb_build_object('message', message, 'throughSeq',head);
END
$$;
REVOKE ALL ON FUNCTION commit_chat FROM PUBLIC;
GRANT EXECUTE ON FUNCTION commit_chat TO krikbuzz_api;
