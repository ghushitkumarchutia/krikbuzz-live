CREATE TABLE match_updates (
  match_id text NOT NULL REFERENCES matches,
  rev bigint NOT NULL CHECK (rev BETWEEN 1 AND 9007199254740991),
  type text NOT NULL CHECK (type IN ('chat','leaderboard','commentary','summary')),
  through_seq bigint NOT NULL CHECK (through_seq >= 0),
  source_key text NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  PRIMARY KEY (match_id, rev),
  UNIQUE (match_id, type, source_key)
);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL REFERENCES matches,
  kind text NOT NULL CHECK (kind IN ('commentary','summary','wicket','push')),
  source_key text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','running','done','parked')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  error_code text,
  UNIQUE (match_id, kind, source_key),
  CHECK ((state = 'running') = (lease_token IS NOT NULL)),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
);
CREATE INDEX jobs_due ON jobs(kind, available_at) WHERE state = 'pending';
CREATE INDEX jobs_leases ON jobs(lease_expires_at) WHERE state = 'running';

CREATE TABLE commentaries (
  match_id text NOT NULL,
  ball_seq bigint NOT NULL,
  line text NOT NULL CHECK (length(line) BETWEEN 1 AND 140 AND line !~ '[[:cntrl:]]'),
  model text NOT NULL,
  prompt_version text NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, ball_seq),
  FOREIGN KEY (match_id, ball_seq) REFERENCES balls
);

CREATE TABLE summaries (
  match_id text NOT NULL,
  innings integer NOT NULL,
  summary text NOT NULL CHECK (length(trim(summary)) > 0),
  highlights jsonb NOT NULL CHECK (jsonb_typeof(highlights) = 'array' AND jsonb_array_length(highlights) = 3),
  model text NOT NULL,
  prompt_version text NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, innings),
  FOREIGN KEY (match_id, innings) REFERENCES innings
);
