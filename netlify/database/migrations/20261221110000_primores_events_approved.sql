-- Primores events used to be public regardless of `approved`. Visibility now depends on `approved` alone,
-- so make sure every existing Primores event stays visible.
UPDATE events SET approved = TRUE WHERE is_primores;
