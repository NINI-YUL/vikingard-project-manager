CREATE TABLE anomaly_issues (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 corp_id text NOT NULL,
 issue_key text NOT NULL,
 status text NOT NULL CHECK(status IN ('open','resolved','retired')),
 source_project_id uuid NOT NULL REFERENCES source_projects(id),
 version_ids uuid[] NOT NULL,
 snapshot jsonb NOT NULL,
 evidence_hash text NOT NULL,
 audit_cursor bigint NOT NULL DEFAULT 0,
 first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 resolved_at timestamptz,
 UNIQUE(corp_id,issue_key)
);
CREATE TABLE anomaly_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 issue_id bigint NOT NULL REFERENCES anomaly_issues(id),
 event_key text NOT NULL,
 action text NOT NULL,
 result text NOT NULL,
 actor_id uuid REFERENCES people(id),
 snapshot jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(issue_id,event_key)
);
CREATE INDEX anomaly_issues_current ON anomaly_issues(corp_id,status);
CREATE INDEX anomaly_events_history ON anomaly_events(occurred_at DESC,id DESC);
CREATE INDEX notification_attempts_recent ON notification_attempts(job_id,attempted_at DESC,id DESC);
