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

test('an idea goes to the pile, gets a day, and is marked posted', async ({ page }) => {
  const id = uid();
  const week = plus(mondayOf(isoDay()), 7); // next week, so other tests' posts stay out of the way
  await page.goto(`/social?week=${week}`);
  await page.getByRole('textbox', { name: 'New post' }).fill(`Thread on keys ${id}`);
  await page.getByRole('combobox', { name: 'Platform' }).selectOption('LinkedIn');
  await page.getByRole('textbox', { name: 'New post' }).press('Enter');
  const pile = page.locator('[data-pile-post]', { hasText: `Thread on keys ${id}` });
  await expect(pile).toContainText('LinkedIn');
  await expect(pile).toContainText('Idea');

  await pile.getByLabel(/Plan .* on/).selectOption(plus(week, 2));
  await expect(page.locator('[data-pile-post]', { hasText: `Thread on keys ${id}` })).toHaveCount(0);
  const card = page.locator(`[data-day="${plus(week, 2)}"] [data-post]`, { hasText: `Thread on keys ${id}` });
  await expect(card).toContainText('Scheduled');
  await expect(page.locator('[data-target="LinkedIn"] [data-tally]')).toContainText('0 posted · 1 planned');

  await card.getByRole('button', { name: 'Posted' }).click();
  await expect(page.locator(`[data-day="${plus(week, 2)}"] [data-post]`, { hasText: `Thread on keys ${id}` })).toContainText('Posted');
  await expect(page.locator('[data-target="LinkedIn"] [data-tally]')).toContainText('1 posted');
});

test('a weekly target shows progress', async ({ page, request }) => {
  const id = uid();
  const week = plus(mondayOf(isoDay()), 14);
  await page.goto(`/social?week=${week}`);
  const box = page.locator('[data-target="Newsletter"]').getByRole('spinbutton');
  await box.fill('2');
  await box.press('Enter');
  await expect(page.locator('[data-target="Newsletter"] [data-tally]')).toContainText('0/2 posted');
  for (const d of [0, 1]) {
    const r = await mcp(request, 'add_post', { title: `Issue ${d} ${id}`, platform: 'newsletter', date: plus(week, d) });
    const postId = r.match(/id (\w+)/)![1];
    await request.post('/api/social/act', { headers: { origin: ORIGIN }, form: { id: postId, action: 'posted', back: '/social' }, maxRedirects: 0 });
  }
  await page.reload();
  await expect(page.locator('[data-target="Newsletter"] [data-tally]')).toContainText('2/2 posted');
  expect(await mcp(request, 'get_social', { week })).toContain('Newsletter: 2/2 posted');
});

test('"Did these go out?" lists past scheduled posts, and the answer can be undone', async ({ page, request }) => {
  const id = uid();
  const r = await mcp(request, 'add_post', { title: `Old announcement ${id}`, platform: 'X', date: isoDay(-3) });
  const postId = r.match(/id (\w+)/)![1];
  await page.goto('/social');
  const row = page.locator(`[data-awaiting-post="${postId}"]`);
  await expect(row).toContainText(`Old announcement ${id}`);
  await row.getByRole('button', { name: 'Posted' }).click();
  await expect(page.locator(`[data-awaiting-post="${postId}"]`)).toHaveCount(0);
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click();
  await page.waitForLoadState('load');
  await expect(page.locator(`[data-awaiting-post="${postId}"]`)).toBeVisible();

  // "Not yet" sends it back to the pile as a draft.
  await page.locator(`[data-awaiting-post="${postId}"]`).getByRole('button', { name: 'Not yet' }).click();
  await expect(page.locator(`[data-pile-post="${postId}"]`)).toContainText('Draft');
});

test('posts appear in the calendar, and the post text is its note', async ({ page, request }) => {
  const id = uid();
  const day = isoDay(1);
  const r = await mcp(request, 'add_post', { title: `Launch post ${id}`, platform: 'Blog', date: day, markdown: `Body of ${id}` });
  const postId = r.match(/id (\w+)/)![1];
  await page.goto(`/calendar?view=week&d=${day}`);
  await expect(page.locator(`[data-day="${day}"]`)).toContainText(`Launch post ${id}`);
  await page.goto(`/o/${postId}`);
  await expect(page.locator('.bn-editor')).toContainText(`Body of ${id}`);
  // Post stays out of the plain type list in the sidebar, and has its own entry.
  await expect(page.locator('nav a[href="/social"]')).toHaveCount(1);
  await expect(page.locator('nav a[href="/t/post"]')).toHaveCount(0);
  expect(await createObject(request, 'type_note', `x ${id}`)).toBeTruthy();
  void H;
});
