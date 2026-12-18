CREATE TABLE IF NOT EXISTS karyam_attendance (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES karyam_users(id),
 day date NOT NULL,
 check_in timestamptz,
 check_out timestamptz,
 status text NOT NULL CHECK(status IN ('present','absent','late','half-day','early_departure')),
 approval_status text NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending','approved','rejected')),
 punctuality text,
 day_type text,
 check_in_location jsonb,
 check_out_location jsonb,
 notes text NOT NULL DEFAULT '',
 rejection_reason text,
 reviewed_by uuid REFERENCES karyam_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,day), CHECK(check_out IS NULL OR (check_in IS NOT NULL AND check_out >= check_in))
);
CREATE INDEX IF NOT EXISTS karyam_attendance_day_idx ON karyam_attendance(day);
CREATE TABLE IF NOT EXISTS karyam_directory (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('contacts','partners')),
 data jsonb NOT NULL,
 created_by uuid NOT NULL REFERENCES karyam_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS karyam_partner_email_unique ON karyam_directory(lower(data->>'email')) WHERE kind='partners';
CREATE INDEX IF NOT EXISTS karyam_directory_kind_idx ON karyam_directory(kind,created_at DESC);
CREATE TABLE IF NOT EXISTS karyam_activity (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid REFERENCES karyam_users(id),
 action text NOT NULL,
 resource text NOT NULL,
 status text NOT NULL CHECK(status IN ('success','error','warning')),
 details text NOT NULL DEFAULT '',
 origin text NOT NULL DEFAULT 'server',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS karyam_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES karyam_users(id),
 title text NOT NULL,
 message text NOT NULL,
 type text NOT NULL,
 is_read boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS karyam_notifications_user_idx ON karyam_notifications(user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS karyam_teams (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL,
 manager_id uuid REFERENCES karyam_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS karyam_team_users (
 team_id uuid NOT NULL REFERENCES karyam_teams(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES karyam_users(id),
 PRIMARY KEY(team_id,user_id)
);
