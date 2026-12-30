CREATE TABLE IF NOT EXISTS sites (
  id         TEXT PRIMARY KEY NOT NULL,
  name       TEXT NOT NULL,
  origin     TEXT NOT NULL UNIQUE,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS visits (
  id         BIGSERIAL PRIMARY KEY,
  site_id    TEXT NOT NULL REFERENCES sites(id),
  event_id   TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  visited_at BIGINT NOT NULL,
  path       TEXT NOT NULL,
  ip         TEXT NOT NULL,
  device     TEXT NOT NULL,
  browser    TEXT NOT NULL,
  UNIQUE (site_id, event_id)
);

CREATE INDEX IF NOT EXISTS by_site_time ON visits(site_id, visited_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS by_time ON visits(visited_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS by_visitor ON visits(site_id, visitor_id);
