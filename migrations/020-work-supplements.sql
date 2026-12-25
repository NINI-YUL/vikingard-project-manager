CREATE TABLE work_supplements (
 id uuid PRIMARY KEY,
 managed_version_id uuid NOT NULL REFERENCES managed_versions(id),
 work_item_id uuid NOT NULL REFERENCES work_items(id),
 stage text NOT NULL CHECK(stage IN ('development','test')),
 round_key text NOT NULL,
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK(ends_at > starts_at),
 reason text NOT NULL CHECK(btrim(reason) <> ''),
 evidence text NOT NULL CHECK(btrim(evidence) <> ''),
 confirmed_by uuid NOT NULL REFERENCES people(id),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 replaces uuid UNIQUE REFERENCES work_supplements(id),
 revoked_at timestamptz,
 revoked_by uuid REFERENCES people(id),
 CHECK((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX work_supplements_version ON work_supplements(managed_version_id,work_item_id);
