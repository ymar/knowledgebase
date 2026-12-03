import { test, expect, createObject, isoDay, mcp, uid } from './helpers';

const ORIGIN = 'http://localhost:4321';
const H = { origin: ORIGIN, 'content-type': 'application/json' };
const plus = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const mondayOf = (iso: string) => plus(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
const stale = async (request: import('@playwright/test').APIRequestContext) => (await (await request.get('/api/tasks/list?scope=stale')).json()) as { id: string; date: string | null }[];

test('dropping a task from Pushed can be undone from the toast', async ({ page, request }) => {
  const id = uid();
  const t = await createObject(request, 'type_task', `Old chore ${id}`, { date: isoDay(-12) });
  await page.goto('/tasks?tab=stale');
  await page.locator(`[data-stale-task="${t.id}"]`).getByRole('button', { name: 'Drop' }).click();
  await expect(page.locator(`[data-stale-task="${t.id}"]`)).toHaveCount(0);
  const toast = page.locator('[data-toast]');
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator(`[data-stale-task="${t.id}"]`)).toBeVisible();
  await expect(page).not.toHaveURL(/undo=/);
});

test('"Someday" and undo put the date back', async ({ page, request }) => {
  const id = uid();
  const date = isoDay(-9);
  const t = await createObject(request, 'type_task', `Someday thing ${id}`, { date });
  await page.goto('/tasks?tab=stale');
  await page.locator(`[data-stale-task="${t.id}"]`).getByRole('button', { name: 'Someday' }).click();
  expect((await stale(request)).some((x) => x.id === t.id)).toBe(false);
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator(`[data-stale-task="${t.id}"]`)).toBeVisible();
  expect((await stale(request)).find((x) => x.id === t.id)?.date).toBe(date);
});

test('a week planner move can be undone', async ({ page, request }) => {
  const id = uid();
  const next = plus(mondayOf(isoDay()), 7);
  const t = await createObject(request, 'type_task', `Planner move ${id}`, { date: next });
  await page.goto(`/tasks?tab=week&week=${next}`);
  const saved = page.waitForResponse((r) => r.url().includes('/api/tasks/move'));
  await page.locator(`[data-plan-card="${t.id}"] [data-plan-move]`).selectOption(plus(next, 2));
  expect((await saved).ok()).toBeTruthy();
  await expect(page.locator('[data-toast]')).toBeVisible();
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click();
  await page.waitForLoadState('load');
  await expect(page.locator(`[data-plan-col="${next}"] [data-plan-card="${t.id}"]`)).toBeVisible();
});

test('wrapping up the day can be undone', async ({ page, request }) => {
  const id = uid();
  const a = await createObject(request, 'type_task', `Wrap A ${id}`, { date: isoDay() });
  const b = await createObject(request, 'type_task', `Wrap B ${id}`, { date: isoDay() });
  await page.goto('/');
  await page.locator('.bn-editor').waitFor();
  const wrap = page.locator('[data-wrap-up]');
  await wrap.locator('summary').click();
  await wrap.getByLabel(`Wrap A ${id}`).check();
  await wrap.getByRole('button', { name: 'Wrap up' }).click();
  await expect(page.locator(`[data-task="${b.id}"]`)).toHaveCount(0);
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click();
  await page.waitForLoadState('load');
  await expect(page.locator(`[data-task="${a.id}"]`)).toHaveAttribute('data-done', 'false');
  await expect(page.locator(`[data-task="${b.id}"]`)).toBeVisible();
});

test('a plan can be undone, and undoing never counts as pushing a task', async ({ request }) => {
  const id = uid();
  const project = await createObject(request, 'type_project', `Plan undo ${id}`);
  const t = await request.post('/api/objects', { headers: H, data: { typeId: 'type_task', title: `Planned ${id}`, workspaceId: 'ws_personal', context: project.id, date: isoDay(5) } }).then((r) => r.json());
  // Plan it onto today, undo (the date goes back to later), twice: a wrongly counted undo would reach "pushed twice".
  for (let i = 0; i < 2; i++) {
    const res = await request.post('/api/tasks/plan', { headers: { origin: ORIGIN }, form: { ctx: project.id, mode: 'forward', date: isoDay(), back: '/tasks' }, maxRedirects: 0 });
    const undo = new URL(res.headers().location, ORIGIN).searchParams.get('undo');
    expect(undo).toBeTruthy();
    const r = await request.post('/api/undo', { headers: H, data: { id: undo } });
    expect(r.ok()).toBeTruthy();
    expect(await mcp(request, 'get_object', { id: t.id })).toContain(`Date: ${new Date(`${isoDay(5)}T00:00:00Z`).getUTCDate()}`);
  }
  expect((await stale(request)).some((x) => x.id === t.id)).toBe(false);
});

test('undo_last in MCP, and nothing left to undo', async ({ request }) => {
  const id = uid();
  const t = await createObject(request, 'type_task', `Mcp undo ${id}`, { date: isoDay(-11) });
  await request.post('/api/tasks/triage', { headers: { origin: ORIGIN }, form: { id: t.id, action: 'drop' }, maxRedirects: 0 });
  expect(await mcp(request, 'undo_last')).toContain('Undid: Dropped');
  expect((await stale(request)).some((x) => x.id === t.id)).toBe(true);
  // Drain whatever else is in the log (other tests' actions), then there is nothing.
  for (let i = 0; i < 30 && !(await mcp(request, 'undo_last')).startsWith('Nothing'); i++);
  expect(await mcp(request, 'undo_last')).toBe('Nothing to undo.');
  expect((await request.post('/api/undo', { headers: H, data: {} })).status()).toBe(404);
});
