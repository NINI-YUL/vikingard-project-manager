ALTER TABLE collection_requests DROP CONSTRAINT collection_requests_outcome_check;
ALTER TABLE collection_requests ADD CHECK(outcome IN ('answered','ineligible','escalated','failed','cancelled','escalation_pending','escalation_review'));
ALTER TABLE collection_escalations ADD COLUMN reviewed_by uuid REFERENCES people(id);
ALTER TABLE collection_escalations ADD COLUMN execution_id text UNIQUE;
ALTER TABLE collection_escalations ADD COLUMN review_reason text;
ALTER TABLE collection_escalations ADD COLUMN reviewed_at timestamptz;
ALTER TABLE collection_escalations ADD COLUMN exhausted boolean NOT NULL DEFAULT false;
ALTER TABLE notification_confirmations ADD COLUMN retry_job_id uuid REFERENCES notification_jobs(id);
