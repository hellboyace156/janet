-- All times are integer milliseconds (UTC).
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE secrets (key TEXT PRIMARY KEY, cipher TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL, created INTEGER NOT NULL, ua TEXT);
CREATE TABLE login_codes (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE oauth_states (state TEXT PRIMARY KEY, expires INTEGER NOT NULL);

-- What JANET knows about the owner. layer: declared | inferred. status: active | pending | rejected
CREATE TABLE facts (
  id INTEGER PRIMARY KEY, grp TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
  layer TEXT NOT NULL DEFAULT 'declared', confidence REAL NOT NULL DEFAULT 1, evidence TEXT,
  status TEXT NOT NULL DEFAULT 'active', updated INTEGER NOT NULL,
  UNIQUE (key, layer)
);

CREATE TABLE clients (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]', domains TEXT NOT NULL DEFAULT '[]',
  priority INTEGER NOT NULL DEFAULT 3, tone TEXT NOT NULL DEFAULT '', avoid TEXT NOT NULL DEFAULT '',
  colors TEXT NOT NULL DEFAULT '', quote_template TEXT NOT NULL DEFAULT '', quote_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL
);

-- The brain: small nodes + typed links. valid_to closes a fact without deleting it.
CREATE TABLE nodes (
  id INTEGER PRIMARY KEY, client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'knowledge', title TEXT NOT NULL, title_key TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'owner', url TEXT,
  importance INTEGER NOT NULL DEFAULT 2, layer TEXT NOT NULL DEFAULT 'declared',
  valid_from INTEGER NOT NULL, valid_to INTEGER, expires INTEGER, used INTEGER NOT NULL DEFAULT 0, last_used INTEGER,
  created INTEGER NOT NULL
);
CREATE INDEX nodes_client ON nodes (client_id, valid_to, created);
CREATE INDEX nodes_key ON nodes (title_key);
CREATE TABLE links (
  a INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE, b INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  rel TEXT NOT NULL, weight REAL NOT NULL DEFAULT 1, PRIMARY KEY (a, b, rel)
);
CREATE INDEX links_b ON links (b);
-- Text is stored without Vietnamese marks so "bao gia" finds "báo giá".
CREATE VIRTUAL TABLE nodes_fts USING fts5 (title, summary, body, tags, tokenize = 'unicode61');

CREATE TABLE events (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT, detail TEXT);
CREATE INDEX events_ts ON events (ts);
CREATE INDEX events_kind ON events (kind, ts);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  due INTEGER, big INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', next_remind INTEGER,
  nudges INTEGER NOT NULL DEFAULT 0, source TEXT, calendar_id TEXT, created INTEGER NOT NULL, done_at INTEGER
);
CREATE INDEX tasks_remind ON tasks (status, next_remind);

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, history_id TEXT, labels TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1, last_scan INTEGER, error TEXT, scan_state TEXT, created INTEGER NOT NULL
);
CREATE TABLE mails (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, gmail_id TEXT NOT NULL,
  thread_id TEXT NOT NULL, from_addr TEXT NOT NULL, from_name TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '', date INTEGER NOT NULL, category TEXT NOT NULL, decided_by TEXT NOT NULL,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL, risk TEXT, node_id INTEGER, briefed INTEGER NOT NULL DEFAULT 0,
  UNIQUE (account_id, gmail_id)
);
CREATE INDEX mails_date ON mails (date);
CREATE TABLE rules (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, pattern TEXT NOT NULL, category TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, UNIQUE (kind, pattern)
);
CREATE TABLE renewals (
  id INTEGER PRIMARY KEY, service TEXT NOT NULL, client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  amount REAL, currency TEXT, due INTEGER, auto INTEGER NOT NULL DEFAULT 1, prev_amount REAL, url TEXT,
  status TEXT NOT NULL DEFAULT 'open', updated INTEGER NOT NULL
);

-- Temporary: headers read while discovering kinds of work. Emptied when discovery ends.
CREATE TABLE discover (
  account_id INTEGER NOT NULL, gmail_id TEXT NOT NULL, addr TEXT, name TEXT, subject TEXT, category TEXT,
  PRIMARY KEY (account_id, gmail_id)
);
CREATE TABLE playbook (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'action', senders TEXT NOT NULL DEFAULT '[]',
  keywords TEXT NOT NULL DEFAULT '[]', who_kind TEXT NOT NULL DEFAULT 'owner', who TEXT NOT NULL DEFAULT '',
  tool TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL DEFAULT '',
  approval TEXT NOT NULL DEFAULT '', level INTEGER NOT NULL DEFAULT 0, examples INTEGER NOT NULL DEFAULT 0,
  samples TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'suggested', updated INTEGER NOT NULL
);
CREATE TABLE proposals (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  priority INTEGER NOT NULL DEFAULT 3, body TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL DEFAULT '',
  playbook_id INTEGER, mail_id INTEGER, payload TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending',
  result TEXT, created INTEGER NOT NULL, decided INTEGER
);
CREATE INDEX proposals_status ON proposals (status, created);
CREATE TABLE learnings (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, text TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending', created INTEGER NOT NULL
);

CREATE TABLE usage (day TEXT NOT NULL, kind TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind));
CREATE TABLE jobs (name TEXT PRIMARY KEY, next_run INTEGER NOT NULL DEFAULT 0, last_run INTEGER, mark TEXT, error TEXT);
CREATE TABLE outbox (id INTEGER PRIMARY KEY, text TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE chat (id INTEGER PRIMARY KEY, msg_id TEXT UNIQUE, role TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL);
