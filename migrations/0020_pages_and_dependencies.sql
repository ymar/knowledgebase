-- 1. Task dependencies: "Depends on" (other tasks of the same workspace that must finish first), used by the
--    timeline and by planning back from a deadline or forward from a start.
UPDATE types SET properties = json_insert(properties, '$[#]',
  json_object('key', 'depends', 'label', 'Depends on', 'kind', 'relation', 'multiple', json('true'), 'target', slug))
WHERE (id = 'type_task' OR id LIKE 'type\_task\_\_%' ESCAPE '\')
  AND NOT EXISTS (SELECT 1 FROM json_each(types.properties) p WHERE json_extract(p.value, '$.key') = 'depends');

-- 2. Pages: a starter type whose "Layout" decides how the page looks: Document, Checklist, Journal, Board or
--    Timeline. Ids follow the starter pattern ('type_page', 'type_page__<workspace id>').
--    Skipped for a workspace that already has a type named Page.
INSERT OR IGNORE INTO types (id, workspace_id, name, slug, icon, color, properties, sort_order, template, enabled, day_key)
SELECT CASE WHEN w.id = 'ws_personal' THEN 'type_page' ELSE 'type_page__' || w.id END,
       w.id, 'Page',
       CASE WHEN w.id = 'ws_personal' THEN 'page' ELSE 'page-' || lower(substr(w.id, 4)) END,
       'layout', '#475569',
       '[{"key":"layout","label":"Layout","kind":"select","options":["Document","Checklist","Journal","Board","Timeline"]}]',
       8, '[]', 1, NULL
FROM workspaces w
WHERE NOT EXISTS (SELECT 1 FROM types t WHERE t.workspace_id = w.id AND lower(t.name) = 'page');
