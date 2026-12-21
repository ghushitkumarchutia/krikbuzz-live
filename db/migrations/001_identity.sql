CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(trim(email)) AND length(email) BETWEEN 3 AND 254),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60 AND name !~ '[[:cntrl:]]'),
  password_hash text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')),
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_digest bytea PRIMARY KEY CHECK (octet_length(token_digest) = 32),
  user_id uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE rate_windows (
  scope text NOT NULL,
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL CHECK (hits > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope, key, window_start)
);
CREATE INDEX rate_windows_expiry ON rate_windows(expires_at);

CREATE TABLE request_keys (
  principal uuid NOT NULL REFERENCES users,
  operation text NOT NULL,
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 128),
  request_digest bytea NOT NULL,
  result_ref text,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (principal, operation, key)
);
CREATE INDEX request_keys_expiry ON request_keys(expires_at);

GRANT SELECT, INSERT (email, name, password_hash) ON users TO krikbuzz_api;
GRANT SELECT, INSERT, UPDATE (revoked_at), DELETE ON sessions TO krikbuzz_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_windows TO krikbuzz_api;
GRANT SELECT ON schema_migrations TO krikbuzz_api;
