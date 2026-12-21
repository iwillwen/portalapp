CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  offer TEXT NOT NULL,
  reply TEXT,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS expiry ON rooms(expires);
