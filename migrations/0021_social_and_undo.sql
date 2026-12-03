-- 1. Undo log: before a bulk-ish task action (move, drop, wrap up, plan) the affected rows are saved here, so
--    one "Undo" can put them back. Entries older than a day, and all but the newest 20 per workspace, are pruned.
CREATE TABLE undo_log (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  label        TEXT NOT NULL,
  snapshot     TEXT NOT NULL CHECK (json_valid(snapshot)),
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_undo_workspace ON undo_log(workspace_id, created_at DESC);

-- 2. Social posts: a starter type with Platform, Status (Idea, Draft, Scheduled, Posted), Date and Link. Date is its
--    daily-notes property, so scheduled posts show on days and in the calendar. The post text is the object's note.
--    Ids follow the starter pattern ('type_post', 'type_post__<workspace id>'). Skipped where a type named Post exists.
INSERT OR IGNORE INTO types (id, workspace_id, name, slug, icon, color, properties, sort_order, template, enabled, day_key)
SELECT CASE WHEN w.id = 'ws_personal' THEN 'type_post' ELSE 'type_post__' || w.id END,
       w.id, 'Post',
       CASE WHEN w.id = 'ws_personal' THEN 'post' ELSE 'post-' || lower(substr(w.id, 4)) END,
       'message', '#db2777',
       '[{"key":"platform","label":"Platform","kind":"select","options":["X","LinkedIn","Instagram","YouTube","Newsletter","Blog"]},{"key":"status","label":"Status","kind":"select","options":["Idea","Draft","Scheduled","Posted"]},{"key":"date","label":"Date","kind":"date"},{"key":"link","label":"Link","kind":"url"}]',
       9, '[]', 1, 'date'
FROM workspaces w
WHERE NOT EXISTS (SELECT 1 FROM types t WHERE t.workspace_id = w.id AND lower(t.name) = 'post');
