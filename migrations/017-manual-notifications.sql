ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_status_check;
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_status_check CHECK(status IN ('planned','sending','accepted','failed','cancelled','sent','unknown'));
ALTER TABLE notification_jobs ADD COLUMN origin text NOT NULL DEFAULT 'scheduled' CHECK(origin IN ('scheduled','manual'));
ALTER TABLE notification_jobs ADD COLUMN actor_id uuid REFERENCES people(id);
ALTER TABLE notification_jobs ADD COLUMN message_snapshot jsonb;
ALTER TABLE notification_jobs ADD COLUMN delivery_binding jsonb;
ALTER TABLE notification_jobs ADD COLUMN provider_record_id text;
ALTER TABLE notification_jobs ADD COLUMN provider_execution_id text UNIQUE;
ALTER TABLE notification_jobs ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
ALTER TABLE notification_jobs ADD COLUMN safe_to_retry boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX notification_manual_inflight ON notification_jobs(work_item_id) WHERE origin='manual' AND status IN ('sending','accepted','unknown');
ALTER TABLE notification_attempts DROP CONSTRAINT notification_attempts_result_check;
ALTER TABLE notification_attempts ADD CONSTRAINT notification_attempts_result_check CHECK(result IN ('sending','accepted','sent','failed','unknown','cancelled'));
ALTER TABLE notification_attempts ADD COLUMN actor_id uuid REFERENCES people(id);
ALTER TABLE notification_attempts ADD COLUMN evidence jsonb;
CREATE TABLE notification_confirmations (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES people(id),
 work_item_id uuid NOT NULL REFERENCES work_items(id),
 version_id uuid NOT NULL REFERENCES managed_versions(id),
 fingerprint text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '10 minutes',
 job_id uuid REFERENCES notification_jobs(id)
);
CREATE INDEX notification_confirmations_expiry ON notification_confirmations(expires_at);
