-- Time estimates, day capacity and stale tasks (inspired by sdras/badumching).
-- 1. Workspace settings as JSON (first key: day_hours, the hours a work day holds; default 8).
ALTER TABLE workspaces ADD COLUMN settings TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings));

-- 2. Tasks get an Estimate: the new "duration" kind, stored as minutes.
UPDATE types SET properties = json_insert(properties, '$[#]', json('{"key":"estimate","label":"Estimate","kind":"duration"}'))
WHERE (id = 'type_task' OR id LIKE 'type\_task\_\_%' ESCAPE '\')
  AND NOT EXISTS (SELECT 1 FROM json_each(types.properties) p WHERE json_extract(p.value, '$.key') = 'estimate');

-- 3. Count how often an open task is pushed to a later date (hidden key _postponed), wherever the date
--    changes (move-to-tomorrow, the property form, bulk edits, MCP). A repeating task moving on after
--    being ticked is not a postponement: completeTask changes last_done at the same time.
CREATE TRIGGER task_postponed AFTER UPDATE OF properties ON objects
WHEN (new.type_id = 'type_task' OR new.type_id LIKE 'type\_task\_\_%' ESCAPE '\')
  AND COALESCE(json_extract(new.properties, '$.done'), 0) = 0
  AND json_extract(old.properties, '$.date') IS NOT NULL
  AND json_extract(new.properties, '$.date') > json_extract(old.properties, '$.date')
  AND json_extract(new.properties, '$.last_done') IS json_extract(old.properties, '$.last_done')
BEGIN
  UPDATE objects
  SET properties = json_set(properties, '$._postponed', COALESCE(json_extract(properties, '$._postponed'), 0) + 1)
  WHERE id = new.id;
END;
