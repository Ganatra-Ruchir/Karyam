CREATE TABLE IF NOT EXISTS karyam_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE CHECK (username = lower(username)),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('root','pending','admin','manager','teamMember','normal','custom')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','disabled')),
  must_change_password boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS karyam_only_one_root ON karyam_users(role) WHERE role = 'root';
CREATE TABLE IF NOT EXISTS karyam_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES karyam_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS karyam_sessions_user_idx ON karyam_sessions(user_id);
CREATE TABLE IF NOT EXISTS karyam_login_attempts (
  attempt_key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 1
);
