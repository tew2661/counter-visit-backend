-- Existing sites retain their origin, ID, visits and root-level scope.
ALTER TABLE sites
  ADD COLUMN path_prefix TEXT NOT NULL DEFAULT '/',
  DROP CONSTRAINT sites_origin_key,
  ADD CONSTRAINT sites_origin_path_prefix_key UNIQUE (origin, path_prefix);
