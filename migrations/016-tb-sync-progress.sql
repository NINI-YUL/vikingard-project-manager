CREATE TABLE tb_sync_jobs (
 id uuid PRIMARY KEY,
 managed_version_id uuid NOT NULL REFERENCES managed_versions(id),
 actor_id uuid REFERENCES people(id),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','current','history','completed','failed','cancelled')),
 current_status text NOT NULL DEFAULT 'pending' CHECK(current_status IN ('pending','running','completed','failed','skipped')),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 error_detail text,
 retry_count integer NOT NULL DEFAULT 0 CHECK(retry_count>=0)
);
CREATE UNIQUE INDEX tb_sync_jobs_active_version ON tb_sync_jobs(managed_version_id) WHERE status IN ('queued','current','history');
CREATE TABLE tb_sync_items (
 job_id uuid NOT NULL REFERENCES tb_sync_jobs(id),
 work_item_id uuid NOT NULL REFERENCES work_items(id),
 source_task_id text NOT NULL,
 expected_stamp text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','completed','failed','skipped')),
 priority boolean NOT NULL DEFAULT false,
 attempts integer NOT NULL DEFAULT 0,
 error_detail text,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(job_id,work_item_id)
);
CREATE INDEX tb_sync_items_pending ON tb_sync_items(status,job_id);
