-- Additive: source presence and all historical facts remain unchanged.
ALTER TABLE work_items ADD COLUMN manual_deletion jsonb CHECK (
  manual_deletion IS NULL OR (
    jsonb_typeof(manual_deletion) = 'object'
    AND manual_deletion ?& ARRAY['state','reason','actorId','confirmedAt']
    AND manual_deletion->>'state' IN ('confirmed','review')
  )
);
