ALTER TABLE managed_versions DROP CONSTRAINT managed_versions_lifecycle_check;
ALTER TABLE managed_versions ADD CONSTRAINT managed_versions_lifecycle_check CHECK(lifecycle IN ('enrolled','stopped','ended','removed'));
ALTER TABLE managed_versions ADD COLUMN resume_pending boolean NOT NULL DEFAULT false;
CREATE TABLE version_lifecycle_events (
 id uuid PRIMARY KEY,
 managed_version_id uuid NOT NULL REFERENCES managed_versions(id),
 action text NOT NULL CHECK(action IN ('release','terminate','stop','remove','resume','archive')),
 actor_id uuid NOT NULL REFERENCES people(id),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL,
 before_state text NOT NULL, after_state text NOT NULL,
 details jsonb NOT NULL
);
CREATE TABLE version_closures (
 managed_version_id uuid PRIMARY KEY REFERENCES managed_versions(id),
 outcome text NOT NULL CHECK(outcome IN ('release','terminate')),
 actual_release_day date,
 archive_selected boolean NOT NULL DEFAULT false,
 closed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 closed_by uuid NOT NULL REFERENCES people(id),
 evidence jsonb NOT NULL,
 CHECK((outcome='release' AND actual_release_day IS NOT NULL) OR (outcome='terminate' AND actual_release_day IS NULL AND NOT archive_selected))
);

ALTER TABLE managed_versions ADD COLUMN source_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE TABLE version_restore_previews (
 token text PRIMARY KEY,
 managed_version_id uuid NOT NULL REFERENCES managed_versions(id),
 actor_id uuid NOT NULL REFERENCES people(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 snapshot jsonb NOT NULL,
 context_token text NOT NULL
);
