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

test('week planner: days, unplanned, move, add and tick', async ({ page, request }) => {
  const id = uid();
  const next = plus(mondayOf(isoDay()), 7); // next week, so other tests' tasks for today stay out of the way
  const wed = plus(next, 2);
  const t = await createObject(request, 'type_task', `Plan me ${id} 1h`, { date: next });
  await page.goto(`/tasks?tab=week&week=${next}`);
  const monday = page.locator(`[data-plan-col="${next}"]`);
  await expect(monday.locator(`[data-plan-card="${t.id}"]`)).toBeVisible();
  await expect(monday.locator('[data-load-text]')).toHaveText('1h/8h');

  // Move with the select (keyboard path): to Wednesday, then to Unplanned.
  let saved = page.waitForResponse((r) => r.url().includes('/api/tasks/move'));
  await page.locator(`[data-plan-card="${t.id}"] [data-plan-move]`).selectOption(wed);
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(page.locator(`[data-plan-col="${wed}"] [data-plan-card="${t.id}"]`)).toBeVisible();
  saved = page.waitForResponse((r) => r.url().includes('/api/tasks/move'));
  await page.locator(`[data-plan-card="${t.id}"]`).dragTo(page.locator('[data-plan-col=""]'), { targetPosition: { x: 30, y: 40 } }); // near the top: the column grows with other specs' tasks
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(page.locator(`[data-plan-col=""] [data-plan-card="${t.id}"]`)).toBeVisible();

  // Add straight into a day; the title syntax still works.
  const input = page.locator(`#add-${next}`);
  await input.fill(`Added in planner ${id} 30m`);
  await input.press('Enter');
  await expect(page.locator(`[data-plan-col="${next}"]`)).toContainText(`Added in planner ${id}`);
  await expect(page.locator(`[data-plan-col="${next}"]`)).toContainText('30m');
  await expect(page.locator(`#add-${next}`)).toBeFocused();

  // Tick in place.
  const card = page.locator(`[data-plan-col="${next}"] [data-plan-card]`, { hasText: `Added in planner ${id}` });
  saved = page.waitForResponse((r) => r.url().includes('/done'));
  await card.locator('[data-plan-toggle]').click();
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(page.locator(`[data-plan-col="${next}"] [data-plan-card]`, { hasText: `Added in planner ${id}` })).toHaveAttribute('data-done', 'true');
});

test('a routine on chosen days moves to the next chosen weekday', async ({ request }) => {
  const id = uid();
  const monday = plus(mondayOf(isoDay()), 14);
  const t = await createObject(request, 'type_task', `Gym ${id}`, { date: monday });
  await mcp(request, 'update_object', { id: t.id, properties: { Repeat: 'Chosen days', 'Repeat on': ['Mon', 'Wed', 'Fri'] } });
  const r1 = await (await request.post(`/api/objects/${t.id}/done`, { headers: H, data: { value: true } })).json();
  expect(r1).toMatchObject({ done: false, date: plus(monday, 2) });
  const r2 = await (await request.post(`/api/objects/${t.id}/done`, { headers: H, data: { value: true } })).json();
  expect(r2.date).toBe(plus(monday, 4));
  const r3 = await (await request.post(`/api/objects/${t.id}/done`, { headers: H, data: { value: true } })).json();
  expect(r3.date).toBe(plus(monday, 7));
});

test('goals week in numbers and past weeks', async ({ page }) => {
  await page.goto('/goals');
  await expect(page.locator('[data-done-count]')).toBeVisible();
  await expect(page.locator('[data-past-weeks] li')).toHaveCount(8);
  await page.locator('[data-past-weeks] a').first().click();
  await expect(page).toHaveURL(/\/goals\?week=/);
  await expect(page.locator('main')).toContainText('Past week');
});

test('accent color per workspace, and a celebration when a day is done', async ({ page, request }) => {
  const id = uid();
  await request.post('/api/workspaces', { headers: { origin: ORIGIN }, form: { id: 'ws_work', name: 'Work', color: '#2563eb', accent: 'blue' }, maxRedirects: 0 });
  await page.context().addCookies([{ name: 'ws', value: 'ws_work', url: ORIGIN }]);
  await page.goto('/tasks');
  await expect(page.locator('style[data-accent="blue"]')).toHaveCount(1);
  const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
  expect(primary.toLowerCase()).toBe('#1d4ed8');
  await request.post('/api/workspaces', { headers: { origin: ORIGIN }, form: { id: 'ws_work', name: 'Work', color: '#2563eb', accent: 'ink' }, maxRedirects: 0 });
  await page.context().addCookies([{ name: 'ws', value: 'ws_personal', url: ORIGIN }]);

  // A far-off day with one task: ticking it finishes the day.
  const day = isoDay(300 + Math.floor(Math.random() * 300));
  const t = await createObject(request, 'type_task', `Last one ${id}`, { date: day });
  await page.goto(`/day/${day}`);
  await page.locator(`[data-task="${t.id}"] [data-toggle]`).click();
  await expect(page.locator('[data-celebrate]')).toBeVisible();
});
