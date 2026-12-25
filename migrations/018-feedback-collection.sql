CREATE TABLE collection_requests (
 id uuid PRIMARY KEY,
 work_item_id uuid NOT NULL REFERENCES work_items(id),
 person_id uuid NOT NULL REFERENCES people(id),
 executor_source_id text NOT NULL,
 started_at timestamptz NOT NULL,
 sent_at timestamptz,
 remind_at timestamptz,
 escalate_at timestamptz,
 reminder_skipped boolean NOT NULL DEFAULT false,
 closed_at timestamptz,
 outcome text CHECK(outcome IN ('answered','ineligible','escalated','failed','cancelled')),
 CHECK ((closed_at IS NULL) = (outcome IS NULL))
);
CREATE UNIQUE INDEX collection_open ON collection_requests(work_item_id) WHERE closed_at IS NULL;
ALTER TABLE notification_jobs ADD COLUMN request_id uuid REFERENCES collection_requests(id);
CREATE INDEX notification_request ON notification_jobs(request_id,planned_at);
CREATE UNIQUE INDEX collection_inflight ON notification_jobs(work_item_id)
 WHERE request_id IS NOT NULL AND status IN ('sending','accepted','unknown');

CREATE TABLE collection_schedule (
 version_id uuid PRIMARY KEY REFERENCES managed_versions(id),
 scanned_at timestamptz NOT NULL,
 read_at timestamptz,
 error_reason text
);
CREATE TABLE collection_escalations (
 id uuid PRIMARY KEY,
 person_id uuid NOT NULL REFERENCES people(id),
 request_ids uuid[] NOT NULL,
 snapshot jsonb NOT NULL,
 status text NOT NULL CHECK(status IN ('sending','sent','failed','unknown')),
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 safe_to_retry boolean NOT NULL DEFAULT false
);
