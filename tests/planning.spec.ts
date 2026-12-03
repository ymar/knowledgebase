import { test, expect, createObject, isoDay, mcp, uid } from './helpers';

const ORIGIN = 'http://localhost:4321';
const H = { origin: ORIGIN, 'content-type': 'application/json' };
const workTask = (request: import('@playwright/test').APIRequestContext, title: string, date?: string) =>
  request.post('/api/objects', { headers: H, data: { typeId: 'type_task__ws_work', title, workspaceId: 'ws_work', ...(date ? { date } : {}) } }).then((r) => r.json());

test('estimates from the title, day capacity on the note, the calendar and the Today tab', async ({ page, request }) => {
  const id = uid();
  await page.context().addCookies([{ name: 'ws', value: 'ws_work', url: ORIGIN }]);
  // A 4-hour work day for Work.
  await request.post('/api/workspaces', { headers: { origin: ORIGIN }, form: { id: 'ws_work', name: 'Work', color: '#2563eb', day_hours: '4' }, maxRedirects: 0 });

  const t = await workTask(request, `Write report ${id} 2h`, isoDay());
  expect(t.title).toBe(`Write report ${id}`);
  await page.goto('/');
  await expect(page.locator('[data-capacity]')).toContainText('2h of 4h');
  await expect(page.locator(`[data-task="${t.id}"]`)).toContainText('2h');

  await workTask(request, `Prepare talk ${id} 2h30`, isoDay());
  await page.reload();
  await expect(page.locator('[data-capacity]')).toContainText('4h30 of 4h · over');
  await page.goto(`/calendar?view=week&d=${isoDay()}`);
  await expect(page.locator(`[data-day="${isoDay()}"] [data-load]`)).toContainText('4h30/4h');
  await page.goto('/tasks');
  await expect(page.locator('[data-capacity]')).toContainText('4h30 of 4h');

  // Estimate in the property form: "1h30" is stored as 90 minutes and shown as 1h30.
  await page.goto(`/o/${t.id}`);
  await page.fill('input[name="p_estimate"]', '90m');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('input[name="p_estimate"]')).toHaveValue('1h30');

  await request.post('/api/workspaces', { headers: { origin: ORIGIN }, form: { id: 'ws_work', name: 'Work', color: '#2563eb', day_hours: '8' }, maxRedirects: 0 });
  await page.context().addCookies([{ name: 'ws', value: 'ws_personal', url: ORIGIN }]);
});

test('tasks you keep pushing: counted, listed and triaged', async ({ page, request }) => {
  const id = uid();
  const t = await createObject(request, 'type_task', `Renew passport ${id}`, { date: isoDay(-1) });
  // Push it twice through the property form path (any date change counts).
  for (const d of [isoDay(1), isoDay(3)]) {
    await request.post(`/api/objects/${t.id}/prop`, { headers: H, data: { key: 'status', value: 'Next up' } });
    await mcp(request, 'update_object', { id: t.id, properties: { Date: d } });
  }
  // Moving it back earlier is not a postponement.
  await mcp(request, 'update_object', { id: t.id, properties: { Date: isoDay(2) } });
  await page.goto('/tasks?tab=stale');
  const row = page.locator(`[data-stale-task="${t.id}"]`);
  await expect(row).toContainText('Pushed 2 times');
  expect(await mcp(request, 'list_stale')).toContain(`Renew passport ${id}`);

  await row.getByRole('button', { name: 'Someday' }).click();
  await expect(page.getByRole('status')).toContainText('back in the Inbox');
  expect(await mcp(request, 'get_object', { id: t.id })).not.toMatch(/^Date:/m);

  const t2 = await createObject(request, 'type_task', `Old thing ${id}`, { date: isoDay(-10) });
  await page.goto('/tasks?tab=stale');
  await page.locator(`[data-stale-task="${t2.id}"]`).getByRole('button', { name: 'Drop' }).click();
  await expect(page.getByRole('status')).toContainText('in the Trash');
  await page.goto('/trash');
  await expect(page.locator('main')).toContainText(`Old thing ${id}`);
});

test('wrap up the day: tick, move the rest, and a line in today’s note', async ({ page, request }) => {
  const id = uid();
  const a = await createObject(request, 'type_task', `Send invoice ${id}`, { date: isoDay() });
  const b = await createObject(request, 'type_task', `Call plumber ${id}`, { date: isoDay() });
  await page.goto('/');
  await page.locator('.bn-editor').waitFor();
  const wrap = page.locator('[data-wrap-up]');
  await wrap.locator('summary').click();
  await wrap.getByLabel(`Send invoice ${id}`).check();
  await wrap.locator('select[name=to]').selectOption({ index: 0 });
  await wrap.locator('input[name=line]').fill(`Good day ${id}`);
  await wrap.getByRole('button', { name: 'Wrap up' }).click();
  await page.waitForLoadState('load');
  await expect(page.locator('.bn-editor')).toContainText(`Good day ${id}`);
  await expect(page.locator(`[data-task="${a.id}"]`)).toHaveAttribute('data-done', 'true');
  await expect(page.locator(`[data-task="${b.id}"]`)).toHaveCount(0);
  expect(await mcp(request, 'get_object', { id: b.id })).toMatch(/Date: \d+ \w+ \d{4}/);
});

test('the goal review counts finished time when tasks have estimates', async ({ page, request }) => {
  const id = uid();
  await mcp(request, 'add_goal', { title: `Fitness ${id}` });
  const goals = await mcp(request, 'get_week');
  const goalId = goals.match(new RegExp(`Fitness ${id} \\(id (\\w+)\\)`))![1];
  const t = await request.post('/api/objects', { headers: H, data: { typeId: 'type_task', title: `Long run ${id} 1h30`, workspaceId: 'ws_personal', context: goalId, date: isoDay() } }).then((r) => r.json());
  await request.post(`/api/objects/${t.id}/done`, { headers: H, data: { value: true } });
  await page.goto('/goals');
  await expect(page.locator('[data-meta]', { hasText: `Fitness ${id}` }).locator('[data-readout]')).toContainText('1h30 done');
  await expect(page.locator('[data-summary]')).toContainText('of your finished time went to');
});
