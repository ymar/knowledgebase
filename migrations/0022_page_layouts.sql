-- Pages get three more layouts: Icebox (tasks parked without a date, thawed later), Social (a page's own
-- posts by stage) and Folder (groups pages in the sidebar). Only the options of the Layout select change;
-- a page's folder, and which posts belong to a page, live in hidden properties (_folder, _page).
UPDATE types SET properties = (
  SELECT json_group_array(
    CASE WHEN json_extract(p.value, '$.key') = 'layout'
         THEN json_set(p.value, '$.options', json('["Document","Checklist","Journal","Board","Timeline","Icebox","Social","Folder"]'))
         ELSE json(p.value) END)
  FROM json_each(types.properties) p)
WHERE id = 'type_page' OR id LIKE 'type\_page\_\_%' ESCAPE '\';
