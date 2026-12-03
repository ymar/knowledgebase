import { test, expect, createObject, checkItem, editor, isoDay, putContent, uid } from './helpers';

test('Checklists: turn items into tasks, and the note links to them', async ({ page, request }) => {
  const id = uid();
  const note = await createObject(request, 'type_note', `Meeting ${id}`);
  await putContent(request, note.id, [checkItem('c1', `Send deck ${id} !! friday`), checkItem('c2', `Book room ${id}`), checkItem('c3', `Keep as is ${id}`)]);
  await page.goto('/tasks?tab=checklists');
  const row = (t: string) => page.locator('[data-check-item]', { hasText: t });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/checklist-tasks') && r.ok()),
    row(`Send deck ${id}`).getByRole('button', { name: /Turn into a task/ }).click(),
  ]);
  await expect(page.getByRole('status')).toContainText('Made 1 task');
  await expect(row(`Send deck ${id}`)).toHaveCount(0);
  await expect(row(`Book room ${id}`)).toBeVisible();

  // It is a real task: title without the syntax, High priority, this note as Context.
  await page.goto('/tasks?tab=open');
  const link = page.getByRole('link', { name: `Send deck ${id}`, exact: true });
  await expect(link).toBeVisible();
  // The note now holds a link where the item was.
  await page.goto(`/o/${note.id}`);
  await editor(page);
  await expect(page.locator('[data-mention]', { hasText: `Send deck ${id}` })).toBeVisible();

  // All of one note's items at once.
  await page.goto('/tasks?tab=checklists');
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/checklist-tasks') && r.ok()),
    page.locator('section', { hasText: `Book room ${id}` }).getByRole('button', { name: 'Turn all into tasks' }).click(),
  ]);
  await expect(page.getByRole('status')).toContainText('Made 2 tasks');
  await expect(page.locator('[data-check-item]', { hasText: id })).toHaveCount(0);
});

test('a daily note item becomes a task planned for that day', async ({ page, request }) => {
  const id = uid();
  const day = isoDay(-3);
  const d = await createObject(request, 'type_day', day);
  await putContent(request, d.id, [checkItem('d1', `Water plants ${id}`)]);
  const r = await request.post(`/api/objects/${d.id}/checklist-tasks`, { headers: { 'content-type': 'application/json', origin: 'http://localhost:4321' }, data: {} });
  expect(r.ok()).toBeTruthy();
  await page.goto('/tasks?tab=today');
  // Planned three days ago and still open: it shows on Today as overdue.
  await expect(page.getByRole('link', { name: `Water plants ${id}`, exact: true })).toBeVisible();
});

test('All workspaces: due tasks from every workspace in one list', async ({ page, request }) => {
  const id = uid();
  await createObject(request, 'type_task', `Personal due ${id}`, { date: isoDay() });
  await createObject(request, 'type_task__ws_work', `Work due ${id}`, { workspaceId: 'ws_work', date: isoDay(-1) });
  await createObject(request, 'type_task__ws_work', `Work later ${id}`, { workspaceId: 'ws_work', date: isoDay(5) });
  await page.goto('/tasks?tab=everywhere');
  const all = page.locator('[data-everywhere]');
  await expect(all.getByText(`Personal due ${id}`)).toBeVisible();
  await expect(all.getByText(`Work due ${id}`)).toBeVisible();
  await expect(all.getByText(`Work later ${id}`)).toHaveCount(0);
  await expect(all.locator('section[aria-label="Work"]')).toBeVisible();
  // Opening a work task switches to that workspace.
  await all.getByText(`Work due ${id}`).click();
  await expect(page).toHaveURL(/\/o\//);
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(`Work due ${id}`);
});

test('weekly triage nudge shows when there is something to triage', async ({ page, request }) => {
  const id = uid();
  await createObject(request, 'type_task', `Undated ${id}`);
  await page.goto('/tasks?tab=today&triage=1');
  const nudge = page.locator('[data-triage]');
  await expect(nudge).toContainText('Weekly triage');
  await nudge.getByRole('link', { name: 'Inbox' }).click();
  await expect(page).toHaveURL(/tab=inbox/);
  await expect(page.locator('[data-triage]')).toHaveCount(0); // not on the lists it points to
  // Without the nudge day (and no ?triage), nothing is shown on a weekday mid-week.
  const wd = new Date(isoDay() + 'T00:00:00Z').getUTCDay();
  await page.goto('/tasks?tab=today');
  await expect(page.locator('[data-triage]')).toHaveCount([5, 6, 0].includes(wd) ? 1 : 0);
});
