-- Routines on chosen days (e.g. Monday, Wednesday and Friday), inspired by sdras/badumching.
-- Task's Repeat gets the option "Chosen days"; the new multi-select "Repeat on" holds the days.
UPDATE types
SET properties = (
  SELECT json_group_array(
    CASE WHEN json_extract(p.value, '$.key') = 'repeat'
         THEN json_set(p.value, '$.options', json('["Daily","Weekdays","Chosen days","Weekly","Monthly","Yearly"]'))
         ELSE json(p.value) END)
  FROM json_each(types.properties) p
)
WHERE (id = 'type_task' OR id LIKE 'type\_task\_\_%' ESCAPE '\');

UPDATE types SET properties = json_insert(properties, '$[#]',
  json('{"key":"repeat_days","label":"Repeat on","kind":"multiselect","options":["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]}'))
WHERE (id = 'type_task' OR id LIKE 'type\_task\_\_%' ESCAPE '\')
  AND NOT EXISTS (SELECT 1 FROM json_each(types.properties) p WHERE json_extract(p.value, '$.key') = 'repeat_days');
