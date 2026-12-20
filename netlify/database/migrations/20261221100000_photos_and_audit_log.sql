-- Extra photos per event. events.photo_filename stays the cover photo (position 0);
-- rows here are the additional photos in display order.
CREATE TABLE event_photos (
  id         SERIAL PRIMARY KEY,
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  filename   TEXT NOT NULL,
  position   INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX event_photos_event_idx ON event_photos (event_id, position);

-- Who changed what, and when. `actor` keeps the email even after a user is deleted.
CREATE TABLE audit_log (
  id        BIGSERIAL PRIMARY KEY,
  at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor     TEXT NOT NULL,
  action    TEXT NOT NULL,
  entity    TEXT NOT NULL,
  entity_id INTEGER,
  summary   TEXT NOT NULL,
  details   JSONB
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);
