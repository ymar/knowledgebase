import { test, expect, isoDay, mcp, uid } from './helpers';

const H = { origin: 'http://localhost:4321', 'content-type': 'application/json' };

test('meta goal, weekly goal, linked tasks and the week review', async ({ page, request }) => {
  const id = uid();
  // A meta goal from All goals.
  await page.goto('/goals?tab=all');
  await page.getByRole('textbox', { name: 'New meta goal' }).fill(`Run a half marathon ${id}`);
  await page.getByRole('textbox', { name: 'New meta goal' }).press('Enter');
  await expect(page.locator('main')).toContainText(`Run a half marathon ${id}`);

  // A weekly goal that serves it, and the week's focus line.
  await page.goto('/goals');
  await page.getByRole('textbox', { name: 'New weekly goal' }).fill(`Three runs ${id}`);
  await page.getByRole('combobox', { name: 'Serves meta goal' }).selectOption({ label: `Run a half marathon ${id}` });
  await page.getByRole('button', { name: /Add/ }).first().click();
  const weekly = page.locator('[data-weekly]', { hasText: `Three runs ${id}` });
  await expect(weekly).toContainText(`→ Run a half marathon ${id}`);
  await page.getByRole('textbox', { name: 'What this week is for' }).fill(`Build the base ${id}`);
  await page.getByRole('textbox', { name: 'What this week is for' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'What this week is for' })).toHaveValue(`Build the base ${id}`);

  // A task for today that serves the weekly goal counts for the meta goal.
  const weeklyId = await weekly.getAttribute('data-weekly');
  const task = (await (await request.post('/api/objects', { headers: H, data: { typeId: 'type_task', title: `Easy 5k ${id}`, workspaceId: 'ws_personal', context: weeklyId, date: isoDay() } })).json());
  await page.reload();
  const meta = page.locator('[data-meta]', { hasText: `Run a half marathon ${id}` });
  await expect(meta.locator('[data-readout]')).toContainText('1 open');
  await expect(weekly).toContainText('0/1 tasks');

  await request.post(`/api/objects/${task.id}/done`, { headers: H, data: { value: true } });
  await page.reload();
  await expect(meta.locator('[data-readout]')).toContainText('1 done');
  await expect(page.locator('[data-summary]')).toContainText(`Run a half marathon ${id}`);

  // Tick the weekly goal: achieved, kept after reload.
  const saved = page.waitForResponse((r) => r.url().includes(`/api/objects/${weeklyId}/prop`));
  await weekly.locator('[data-achieve]').click();
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(page.locator(`[data-weekly="${weeklyId}"]`)).toHaveAttribute('data-done', 'true');

  // Today's note shows the week's focus.
  await page.goto('/');
  await expect(page.locator('[data-week-focus]')).toContainText(`Build the base ${id}`);

  // Mark the week reviewed.
  await page.goto('/goals');
  await page.getByRole('button', { name: /Mark week reviewed|Week reviewed/ }).click();
  await expect(page.getByRole('button', { name: 'Week reviewed' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Week reviewed' }).click();
  await expect(page.getByRole('button', { name: 'Mark week reviewed' })).toBeVisible();
});

test('a meta goal with nothing this week is called out', async ({ page, request }) => {
  const id = uid();
  const out = await mcp(request, 'add_goal', { title: `Learn Spanish ${id}` });
  expect(out).toContain('Added meta goal');
  await page.goto('/goals');
  await expect(page.locator('[data-meta]', { hasText: `Learn Spanish ${id}` }).locator('[data-readout]')).toContainText('Nothing this week · never touched');
  await expect(page.locator('[data-summary]')).toContainText(`Learn Spanish ${id} (never touched)`);
});

test('weeks navigate, MCP reads the week, Goal stays out of the type list', async ({ page, request }) => {
  const id = uid();
  await mcp(request, 'add_goal', { title: `Ship v2 ${id}` });
  await mcp(request, 'add_goal', { title: `Write launch post ${id}`, weekly: true, part_of: `Ship v2 ${id}` });
  await mcp(request, 'set_week_intention', { intention: `Launch week ${id}` });
  const week = await mcp(request, 'get_week');
  expect(week).toContain(`Write launch post ${id} → Ship v2 ${id}`);

  await page.goto('/goals');
  await page.waitForLoadState('networkidle');
  await page.keyboard.press('[');
  await expect(page).toHaveURL(/\/goals\?week=\d{4}-\d{2}-\d{2}/);
  await expect(page.locator('main')).toContainText('Past week');
  await expect(page.locator('nav a[href="/goals"]')).toHaveCount(1);
  await expect(page.locator('nav a[href="/t/goal"]')).toHaveCount(0);
});

test('goals page has no horizontal overflow on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/goals', '/goals?tab=all']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
});

test('ISO week numbers, also around New Year', async ({ page }) => {
  for (const [week, n] of [['2026-11-30', 49], ['2026-12-31', 53], ['2027-01-04', 1], ['2025-12-29', 1]] as const) {
    await page.goto(`/goals?week=${week}`);
    await expect(page.locator('main .eyebrow').first()).toContainText(`Week ${n}`);
  }
});
