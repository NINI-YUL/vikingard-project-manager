-- Position is explicit profile data; do not infer it from task functions or access roles.
ALTER TABLE people ADD COLUMN position text CHECK (
  position IS NULL OR (position = btrim(position) AND char_length(position) BETWEEN 1 AND 50)
);
