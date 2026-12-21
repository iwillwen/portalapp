CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  offer TEXT NOT NULL,
  reply TEXT,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS expiry ON rooms(expires);

-- Independent of rooms so cancellation and successful pairing cannot refund quota.
CREATE TABLE IF NOT EXISTS pair_issues (
  nonce TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS issues_source_expiry ON pair_issues(source,expires);
CREATE INDEX IF NOT EXISTS issues_expiry ON pair_issues(expires);
