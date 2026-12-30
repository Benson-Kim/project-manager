CREATE TABLE IF NOT EXISTS licence_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  licence_id TEXT NOT NULL REFERENCES licence (licence_id),
  action TEXT NOT NULL CHECK (action IN ('activated', 'activated_again', 'refused', 'confirmed')),
  machine_hash TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS licence_event_licence ON licence_event (licence_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS licence_event_confirmed ON licence_event (licence_id, machine_hash)
  WHERE action = 'confirmed';

CREATE TRIGGER IF NOT EXISTS licence_event_no_update BEFORE UPDATE ON licence_event
BEGIN
  SELECT RAISE(ABORT, 'licence_event is append only');
END;

CREATE TRIGGER IF NOT EXISTS licence_event_no_delete BEFORE DELETE ON licence_event
BEGIN
  SELECT RAISE(ABORT, 'licence_event is append only');
END;
