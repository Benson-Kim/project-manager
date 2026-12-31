CREATE TABLE IF NOT EXISTS purchase (
  source_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('perpetual', 'subscription')),
  customer_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  expires_at INTEGER,
  state_at INTEGER NOT NULL,
  mailed_quantity INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE licence ADD COLUMN source_id TEXT;
ALTER TABLE licence ADD COLUMN seat INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS licence_seat ON licence (source_id, seat)
  WHERE source_id IS NOT NULL;
