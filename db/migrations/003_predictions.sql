CREATE TABLE predictions (
  match_id text NOT NULL,
  innings integer NOT NULL,
  over_no smallint NOT NULL,
  user_id uuid NOT NULL REFERENCES users,
  bucket text NOT NULL CHECK (bucket IN ('0–5','6–10','11+')),
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','scored','void')),
  points smallint,
  PRIMARY KEY (match_id, innings, over_no, user_id),
  FOREIGN KEY (match_id, innings, over_no) REFERENCES overs,
  CHECK ((state = 'scored') = (points IS NOT NULL) AND points IN (0,3,10))
);
CREATE INDEX predictions_personal ON predictions(match_id, user_id);
CREATE TABLE standings (
  match_id text NOT NULL REFERENCES matches,
  user_id uuid NOT NULL REFERENCES users,
  points bigint NOT NULL DEFAULT 0 CHECK (points >= 0),
  PRIMARY KEY (match_id, user_id)
);
CREATE INDEX standings_rank ON standings(match_id, points DESC, user_id);
