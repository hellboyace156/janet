-- What JANET wrote for the owner: drafts, quotes, posts, reports. Kept per client.
CREATE TABLE works (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  request TEXT NOT NULL DEFAULT '', output TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX works_client ON works (client_id, updated);
CREATE INDEX works_updated ON works (updated);
