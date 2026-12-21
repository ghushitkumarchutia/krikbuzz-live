CREATE TABLE matches (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  team_a text NOT NULL,
  team_b text NOT NULL CHECK (team_a <> team_b),
  current_innings integer NOT NULL DEFAULT 1 CHECK (current_innings > 0),
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq BETWEEN 0 AND 9007199254740991),
  last_rev bigint NOT NULL DEFAULT 0 CHECK (last_rev BETWEEN 0 AND 9007199254740991),
  next_due_at timestamptz NOT NULL DEFAULT now(),
  scheduled boolean NOT NULL DEFAULT true
);

CREATE TABLE players (
  match_id text NOT NULL REFERENCES matches,
  player_id integer NOT NULL CHECK (player_id > 0),
  team text NOT NULL,
  name text NOT NULL,
  batting_order smallint NOT NULL CHECK (batting_order BETWEEN 1 AND 11),
  can_bowl boolean NOT NULL,
  PRIMARY KEY (match_id, player_id),
  UNIQUE (match_id, team, batting_order),
  UNIQUE (match_id, team, player_id)
);

CREATE TABLE innings (
  match_id text NOT NULL REFERENCES matches,
  innings integer NOT NULL CHECK (innings > 0),
  batting_team text NOT NULL,
  target integer CHECK (target > 0),
  runs integer NOT NULL DEFAULT 0 CHECK (runs >= 0),
  wickets smallint NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls smallint NOT NULL DEFAULT 0 CHECK (legal_balls BETWEEN 0 AND 30),
  extras integer NOT NULL DEFAULT 0 CHECK (extras BETWEEN 0 AND runs),
  striker integer NOT NULL,
  non_striker integer NOT NULL CHECK (non_striker <> striker),
  next_batter smallint NOT NULL DEFAULT 3 CHECK (next_batter BETWEEN 3 AND 12),
  status text NOT NULL CHECK (status IN ('planned','active','closed')),
  first_seq bigint CHECK (first_seq > 0),
  last_seq bigint,
  PRIMARY KEY (match_id, innings),
  FOREIGN KEY (match_id, batting_team, striker) REFERENCES players(match_id, team, player_id),
  FOREIGN KEY (match_id, batting_team, non_striker) REFERENCES players(match_id, team, player_id),
  CHECK ((first_seq IS NULL) = (last_seq IS NULL) AND last_seq >= first_seq),
  CHECK (status <> 'closed' OR last_seq IS NOT NULL),
  CHECK (status = 'planned' OR (innings % 2 = 0) = (target IS NOT NULL))
);
CREATE UNIQUE INDEX one_active_innings ON innings(match_id) WHERE status = 'active';
ALTER TABLE matches ADD FOREIGN KEY (id, current_innings)
  REFERENCES innings(match_id, innings) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE overs (
  match_id text NOT NULL,
  innings integer NOT NULL,
  over_no smallint NOT NULL CHECK (over_no BETWEEN 1 AND 5),
  state text NOT NULL CHECK (state IN ('planned','open','started','completed','partial','void')),
  first_seq bigint CHECK (first_seq > 0),
  last_seq bigint,
  legal_balls smallint NOT NULL DEFAULT 0 CHECK (legal_balls BETWEEN 0 AND 6),
  runs integer NOT NULL DEFAULT 0 CHECK (runs >= 0),
  PRIMARY KEY (match_id, innings, over_no),
  FOREIGN KEY (match_id, innings) REFERENCES innings,
  CHECK ((state = 'completed') = (legal_balls = 6)),
  CHECK ((state IN ('started','completed','partial')) = (first_seq IS NOT NULL)),
  CHECK ((first_seq IS NULL) = (last_seq IS NULL) AND last_seq >= first_seq),
  CHECK (first_seq IS NOT NULL OR (legal_balls = 0 AND runs = 0))
);
CREATE UNIQUE INDEX one_open_over ON overs(match_id) WHERE state = 'open';

CREATE TABLE balls (
  match_id text NOT NULL,
  seq bigint NOT NULL CHECK (seq BETWEEN 1 AND 9007199254740991),
  innings integer NOT NULL,
  over_no smallint NOT NULL,
  delivery integer NOT NULL CHECK (delivery > 0),
  batter_id integer NOT NULL,
  bowler_id integer NOT NULL CHECK (batter_id <> bowler_id),
  kind text NOT NULL,
  bat_runs smallint NOT NULL CHECK (bat_runs IN (0,1,2,3,4,6)),
  extras smallint NOT NULL CHECK (extras IN (0,1)),
  runs smallint NOT NULL CHECK (runs = bat_runs + extras),
  legal boolean NOT NULL,
  wicket boolean NOT NULL,
  generated_at timestamptz NOT NULL,
  score jsonb NOT NULL CHECK (jsonb_typeof(score) = 'object' AND score ?& ARRAY['runs','wickets','legalBalls','overs','runRate','status']),
  prediction_target jsonb NOT NULL CHECK (jsonb_typeof(prediction_target) = 'object' AND prediction_target ?& ARRAY['innings','over']),
  PRIMARY KEY (match_id, seq),
  UNIQUE (match_id, innings, over_no, delivery),
  FOREIGN KEY (match_id, innings, over_no) REFERENCES overs,
  FOREIGN KEY (match_id, batter_id) REFERENCES players,
  FOREIGN KEY (match_id, bowler_id) REFERENCES players,
  CHECK (
    (kind = 'runs' AND legal AND NOT wicket AND extras = 0) OR
    (kind = 'bowled' AND legal AND wicket AND runs = 0) OR
    (kind IN ('wide','no-ball') AND NOT legal AND NOT wicket AND bat_runs = 0 AND extras = 1)
  )
);
CREATE INDEX balls_innings ON balls(match_id, innings, seq);
GRANT SELECT ON matches, players, innings, overs, balls TO krikbuzz_api;
