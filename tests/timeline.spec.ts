import { test, expect, createObject, isoDay, mcp, uid } from './helpers';

const ORIGIN = 'http://localhost:4321';
const H = { origin: ORIGIN, 'content-type': 'application/json' };
const mondayOf = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const plus = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const short = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const task = (request: import('@playwright/test').APIRequestContext, title: string, context: string, extra: Record<string, unknown> = {}) =>
  request.post('/api/objects', { headers: H, data: { typeId: 'type_task', title, workspaceId: 'ws_personal', context, ...extra } }).then((r) => r.json());

/** Design 2d -> Build 1d -> Ship 1d, all for one project. */
async function chain(request: import('@playwright/test').APIRequestContext, id: string) {
  const project = await createObject(request, 'type_project', `Launch ${id}`);
  const a = await task(request, `Design ${id} 16h`, project.id);
  const b = await task(request, `Build ${id} 8h`, project.id);
  const c = await task(request, `Ship ${id}`, project.id);
  await mcp(request, 'update_object', { id: b.id, properties: { 'Depends on': [a.id] } });
  await mcp(request, 'update_object', { id: c.id, properties: { 'Depends on': [b.id] } });
  return { project, a, b, c };
}
const bar = (page: import('@playwright/test').Page, t: { id: string }) => page.locator(`[data-bar="${t.id}"]`);

test('plan forward from a start date', async ({ page, request }) => {
  const id = uid();
  const { project, a, b, c } = await chain(request, id);
  const start = plus(mondayOf(isoDay()), 14);
  await page.goto(`/tasks?tab=timeline&ctx=${project.id}&from=${start}`);
  await page.locator('[data-plan-form] input[value=forward]').check();
  await page.evaluate((d) => { (document.querySelector('[data-plan-form] input[name=date]') as HTMLInputElement).value = d; }, start);
  await page.locator('[data-plan-form]').getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Planned 3 tasks forward');
  // Design: Mon-Tue (16h = 2 days), Build: Wed, Ship: Thu.
  await expect(bar(page, a)).toHaveAttribute('title', new RegExp(`${short(start)} – ${short(plus(start, 1))}`));
  await expect(bar(page, b)).toHaveAttribute('title', new RegExp(`${short(plus(start, 2))}`));
  await expect(bar(page, c)).toHaveAttribute('title', new RegExp(`${short(plus(start, 3))}`));
  await expect(page.locator(`[data-row="${b.id}"] [data-deps]`)).toContainText(`after Design ${id}`);
  await expect(page.locator('[data-bar][data-late]')).toHaveCount(0);
});

test('plan back from a due date, over a weekend', async ({ page, request }) => {
  const id = uid();
  const { project, a, b, c } = await chain(request, id);
  const due = plus(mondayOf(isoDay()), 18); // a Friday, two weeks and a bit ahead
  await page.goto(`/tasks?tab=timeline&ctx=${project.id}&from=${plus(due, -11)}`);
  await page.locator('[data-plan-form] input[value=back]').check();
  await page.evaluate((d) => { (document.querySelector('[data-plan-form] input[name=date]') as HTMLInputElement).value = d; }, due);
  await page.locator('[data-plan-form]').getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Planned 3 tasks back');
  // Ship ends on the Friday, Build the day before, Design the two working days before that.
  await expect(bar(page, c)).toHaveAttribute('title', new RegExp(short(due)));
  await expect(bar(page, b)).toHaveAttribute('title', new RegExp(short(plus(due, -1))));
  await expect(bar(page, a)).toHaveAttribute('title', new RegExp(`${short(plus(due, -3))} – ${short(plus(due, -2))}`));
});

test('a task that starts before what it waits for is marked, and a loop is refused', async ({ page, request }) => {
  const id = uid();
  const { project, a, b, c } = await chain(request, id);
  const day = plus(mondayOf(isoDay()), 21);
  for (const t of [a, b, c]) await mcp(request, 'update_object', { id: t.id, properties: { Date: day } });
  await page.goto(`/tasks?tab=timeline&ctx=${project.id}&from=${day}`);
  await expect(bar(page, b)).toHaveAttribute('data-late', 'true');
  await expect(page.locator(`[data-row="${b.id}"] [data-deps]`)).toContainText('starts too early');

  // A -> B -> C and C -> A would loop.
  await mcp(request, 'update_object', { id: a.id, properties: { 'Depends on': [c.id] } });
  await page.locator('[data-plan-form] input[value=forward]').check();
  await page.locator('[data-plan-form]').getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('depend on each other in a loop');
});

test('planning does not count as pushing a task, and finished tasks stay out of the plan', async ({ request }) => {
  const id = uid();
  const { project, a, c } = await chain(request, id);
  const today = isoDay();
  await mcp(request, 'update_object', { id: a.id, properties: { Date: today } });
  const before = await mcp(request, 'list_stale');
  await request.post(`/api/objects/${c.id}/done`, { headers: H, data: { value: true } });
  const form = new URLSearchParams({ ctx: project.id, mode: 'forward', date: plus(today, 30), back: '/tasks?tab=timeline' });
  const res = await request.post('/api/tasks/plan', { headers: { origin: ORIGIN }, form: Object.fromEntries(form), maxRedirects: 0 });
  expect(res.status()).toBe(303);
  expect(decodeURIComponent(res.headers().location)).toContain('Planned 2 tasks');
  // Moving `a` 30 days later did not make it a "pushed" task.
  expect(await mcp(request, 'list_stale')).toBe(before);
});

test('timeline on the Tasks page: pick a project and page through weeks', async ({ page, request }) => {
  const id = uid();
  const project = await createObject(request, 'type_project', `Roadmap ${id}`);
  const t = await task(request, `Milestone ${id}`, project.id, { date: isoDay(), deadline: isoDay(3) });
  await page.goto('/tasks?tab=timeline');
  await page.waitForLoadState('networkidle');
  await page.getByRole('combobox', { name: 'Pick a goal, project or page' }).fill(`Roadmap ${id}`);
  await page.locator('[role=option]', { hasText: `Roadmap ${id}` }).click();
  await expect(page).toHaveURL(new RegExp(`ctx=${project.id}`));
  await expect(bar(page, t)).toBeVisible();
  await page.waitForLoadState('networkidle'); // the [ and ] keys are wired by the page's script
  await page.keyboard.press(']');
  await expect(page).toHaveURL(/from=/);
  await expect(page.locator(`[data-bar="${t.id}"]`)).toHaveCount(0);
});
