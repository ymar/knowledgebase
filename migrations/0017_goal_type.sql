-- Goals: a starter type in every workspace. A goal without "Week of" is a meta goal (long-running);
-- a goal with "Week of" (that week's Monday) is a weekly goal, usually "Part of" a meta goal.
-- Tasks serve a goal through their Context. Ids follow the starter pattern ('type_goal', 'type_goal__<ws>').
-- Skipped for a workspace that already has a type named Goal.
INSERT OR IGNORE INTO types (id, workspace_id, name, slug, icon, color, properties, sort_order, template, enabled, day_key)
SELECT CASE WHEN w.id = 'ws_personal' THEN 'type_goal' ELSE 'type_goal__' || w.id END,
       w.id, 'Goal',
       CASE WHEN w.id = 'ws_personal' THEN 'goal' ELSE 'goal-' || lower(substr(w.id, 4)) END,
       'target', '#d97706',
       json_array(
         json_object('key', 'status', 'label', 'Status', 'kind', 'select', 'options', json_array('Active', 'Paused', 'Achieved', 'Dropped')),
         json_object('key', 'week', 'label', 'Week of', 'kind', 'date'),
         json_object('key', 'parent', 'label', 'Part of', 'kind', 'relation',
                     'target', CASE WHEN w.id = 'ws_personal' THEN 'goal' ELSE 'goal-' || lower(substr(w.id, 4)) END),
         json_object('key', 'target', 'label', 'Target date', 'kind', 'date')
       ),
       7, '[]', 1, NULL
FROM workspaces w
WHERE NOT EXISTS (SELECT 1 FROM types t WHERE t.workspace_id = w.id AND lower(t.name) = 'goal');
