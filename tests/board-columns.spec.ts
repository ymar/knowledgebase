import { test, expect, createObject, uid } from './helpers';

test('Board: switch to your own columns, add, move, rename and delete', async ({ page, request }) => {
  const id = uid();
  const board = await createObject(request, 'type_page', `Sprint ${id}`, { layout: 'Board' });
  await createObject(request, 'type_task', `Loose ${id}`, { context: board.id });
  await page.goto(`/o/${board.id}`);
  // Starts on the task statuses, with the switch.
  await expect(page.locator('[data-board] [data-column]').first()).toBeVisible();
  await Promise.all([page.waitForResponse((r) => r.url().includes('/columns') && r.ok()), page.getByRole('button', { name: /Use my own columns/ }).click()]);
  await expect(page.locator('[data-page-board] [data-column]')).toHaveCount(3);
  // A task without a column marker is in the first one.
  await expect(page.locator('[data-column="Not started"]')).toContainText(`Loose ${id}`);

  // Add in a column.
  await page.getByLabel('New task in In progress').fill(`Build ${id}`);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-column="In progress"]')).toContainText(`Build ${id}`);

  // Add a column, then move a card there with its select.
  await page.getByLabel('New column').fill('Review');
  await Promise.all([page.waitForResponse((r) => r.url().includes('/columns') && r.ok()), page.keyboard.press('Enter')]);
  await expect(page.locator('[data-column="Review"]')).toBeVisible();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/columns') && r.ok()),
    page.getByLabel(`Column of Build ${id}`).selectOption('Review'),
  ]);
  await page.reload();
  await expect(page.locator('[data-column="Review"]')).toContainText(`Build ${id}`);

  // Drag works too.
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/columns') && r.ok()),
    page.locator(`[data-card]`, { hasText: `Loose ${id}` }).dragTo(page.locator('[data-column="Done"]')),
  ]);
  // Done ticks the task, and the page reloads itself to show it.
  await expect(page.locator('[data-column="Done"]')).toContainText(`Loose ${id}`);

  // Renaming keeps the tasks in it.
  await page.getByLabel('Edit column Review').click();
  await page.getByLabel('Rename column Review').fill('QA');
  await Promise.all([page.waitForResponse((r) => r.url().includes('/columns') && r.ok()), page.keyboard.press('Enter')]);
  await expect(page.locator('[data-column="QA"]')).toContainText(`Build ${id}`);

  // Deleting a column sends its tasks back to where their status puts them (In progress, as made there).
  page.once('dialog', (d) => void d.accept());
  await page.getByLabel('Edit column QA').click();
  await Promise.all([page.waitForResponse((r) => r.url().includes('/columns') && r.ok()), page.locator('[data-column="QA"]').getByRole('button', { name: 'Delete column' }).click()]);
  await expect(page.locator('[data-column="QA"]')).toHaveCount(0);
  await expect(page.locator('[data-column="In progress"]')).toContainText(`Build ${id}`);

  // Back to the statuses.
  await Promise.all([page.waitForResponse((r) => r.url().includes('/columns') && r.ok()), page.getByRole('button', { name: 'Back to the task statuses' }).click()]);
  await expect(page.locator('[data-board] [data-column="In progress"]')).toBeVisible();
  await expect(page.locator('[data-page-board] [data-column]')).toHaveCount(0);
});

test('Board columns: the rules the endpoint enforces', async ({ page, request }) => {
  const id = uid();
  const a = await createObject(request, 'type_page', `A ${id}`, { layout: 'Board' });
  const b = await createObject(request, 'type_page', `B ${id}`, { layout: 'Board' });
  const post = (pid: string, body: object) => request.post(`/api/pages/${pid}/columns`, { headers: { 'content-type': 'application/json', origin: 'http://localhost:4321' }, data: body });
  // Needs the own-columns mode first, and a Board page.
  expect((await post(a.id, { op: 'add', name: 'X' })).status()).toBe(400);
  expect((await post(a.id, { op: 'use' })).ok()).toBeTruthy();
  expect((await post(b.id, { op: 'use' })).ok()).toBeTruthy();
  expect((await post(a.id, { op: 'add', name: 'not STARTED' })).status()).toBe(400); // same name, any case
  expect((await post(a.id, { op: 'add', name: '   ' })).status()).toBe(400);
  expect((await post(a.id, { op: 'delete', name: 'Nope' })).status()).toBe(400);
  const note = await createObject(request, 'type_note', `Not a board ${id}`);
  expect((await post(note.id, { op: 'use' })).status()).toBe(400);

  // Moving a task to a column is kept per board.
  const t = await createObject(request, 'type_task', `Both ${id}`, { context: a.id });
  expect((await post(a.id, { op: 'move', id: t.id, column: 'Done' })).ok()).toBeTruthy();
  await page.goto(`/o/${a.id}`);
  await expect(page.locator('[data-column="Done"]')).toContainText(`Both ${id}`);
});

test('Board columns named like a status keep the board and the Tasks page in one state', async ({ page, request }) => {
  const id = uid();
  const board = await createObject(request, 'type_page', `Sync ${id}`, { layout: 'Board' });
  await request.post(`/api/pages/${board.id}/columns`, { headers: { 'content-type': 'application/json', origin: 'http://localhost:4321' }, data: { op: 'use' } });
  const t = await createObject(request, 'type_task', `Sync me ${id}`, { context: board.id });
  await page.goto(`/o/${board.id}`);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/columns') && r.ok()),
    page.getByLabel(`Column of Sync me ${id}`).selectOption('In progress'),
  ]);
  // The Tasks board shows it under the same status.
  await page.goto('/tasks?tab=board');
  await expect(page.locator('[data-board] [data-column="In progress"]')).toContainText(`Sync me ${id}`);
  // Changing the status elsewhere moves it on the page board.
  await request.post(`/api/tasks/status`, { headers: { 'content-type': 'application/json', origin: 'http://localhost:4321' }, data: { id: t.id, status: 'Blocked' } });
  await page.goto(`/o/${board.id}`);
  await expect(page.locator('[data-page-board] [data-column="In progress"]')).toContainText(`Sync me ${id}`); // no Blocked column: it stays where it was
  // Done in the column ticks the task.
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/columns') && r.ok()),
    page.getByLabel(`Column of Sync me ${id}`).selectOption('Done'),
  ]);
  await page.goto(`/o/${board.id}`);
  await expect(page.locator('[data-page-board] [data-column="Done"]')).toContainText(`Sync me ${id}`);
  await page.goto('/tasks?tab=completed');
  await expect(page.getByText(`Sync me ${id}`)).toBeVisible();
});
