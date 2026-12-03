import { test, expect, createObject, editor, paragraph, putContent, saveNow, text, uid } from './helpers';

async function newPage(page: import('@playwright/test').Page, title: string, layout: string) {
  await page.goto('/t/page');
  await page.getByRole('radio', { name: new RegExp(`^\\s*${layout}`) }).check();
  await page.fill('[data-page-create] input[name=title]', title);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/o\//);
}

test('a page picks its layout when it is created', async ({ page }) => {
  const id = uid();
  await page.goto('/t/page');
  await expect(page.locator('[data-page-create] input[name=layout]')).toHaveCount(5);
  await newPage(page, `Notes ${id}`, 'Document');
  await expect(page.locator('[data-timeline], [data-journal]')).toHaveCount(0);
  await expect(page.locator('select[name=p_layout]')).toHaveValue('Document');
});

test('Checklist: the page tasks lead, notes below', async ({ page }) => {
  const id = uid();
  await newPage(page, `Groceries ${id}`, 'Checklist');
  await expect(page.locator('select[name=p_layout]')).toHaveValue('Checklist');
  const section = page.locator('[data-tasks]');
  await expect(section).toBeVisible();
  await page.getByRole('textbox', { name: 'New task for this object' }).fill(`Oat milk ${id}`);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-tasks]')).toContainText(`Oat milk ${id}`);
  // The tasks come before the editor, and there is no List/Board switch to lose.
  await editor(page);
  const order = await page.evaluate(() => {
    const t = document.querySelector('[data-tasks]')!;
    const e = document.querySelector('.bn-editor')!;
    return !!(t.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true);
  await expect(page.getByRole('group', { name: 'Show tasks as' })).toHaveCount(0);
});

test('Board: the page tasks as columns by status', async ({ page, request }) => {
  const id = uid();
  await newPage(page, `Sprint ${id}`, 'Board');
  const pageId = page.url().split('/o/')[1].split(/[?#]/)[0];
  const t = await request.post('/api/objects', { headers: { origin: 'http://localhost:4321', 'content-type': 'application/json' }, data: { typeId: 'type_task', title: `Fix login ${id}`, workspaceId: 'ws_personal', context: pageId } }).then((r) => r.json());
  await page.reload();
  const card = page.locator(`[data-card="${t.id}"]`);
  await expect(card).toBeVisible();
  const saved = page.waitForResponse((r) => r.url().includes('/api/tasks/status'));
  await card.locator('[data-status]').selectOption('In progress');
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(page.locator(`[data-column="In progress"] [data-card="${t.id}"]`)).toBeVisible();
});

test('Timeline: the page shows its tasks as bars and can plan them', async ({ page }) => {
  const id = uid();
  await newPage(page, `Roadmap ${id}`, 'Timeline');
  await expect(page.locator('[data-timeline]')).toBeVisible();
  await page.locator('[data-timeline-add] input[name=title]').fill(`Kickoff ${id} 2h`);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-timeline] [data-bar]')).toHaveCount(1);
  await expect(page.locator('[data-plan-form]')).toContainText(`Roadmap ${id}`);
});

test('Journal: one entry per day, started from the page text', async ({ page, request }) => {
  const id = uid();
  await newPage(page, `Gratitude ${id}`, 'Journal');
  const pageId = page.url().split('/o/')[1].split(/[?#]/)[0];
  await putContent(request, pageId, [paragraph('t1', [text(`Grateful for ${id}:`)])]);
  await page.reload();
  await expect(page.locator('[data-journal]')).toContainText('No entries yet');
  await page.locator('[data-new-entry]').click();
  await expect(page).toHaveURL(/\/o\//);
  await expect(page.locator('[data-journal-back]')).toContainText(`Gratitude ${id}`);
  await expect(page.locator('.bn-editor')).toContainText(`Grateful for ${id}:`);
  const entryUrl = page.url();
  await page.locator('[data-journal-back]').click();
  await expect(page.locator('[data-entry]')).toHaveCount(1);
  await expect(page.locator('[data-entry]')).toContainText(`Grateful for ${id}:`);
  // A second click opens today's entry again instead of making another.
  await page.locator('[data-new-entry]').click();
  await expect(page).toHaveURL(entryUrl);
  expect(await createObject(request, 'type_note', `Unrelated ${id}`)).toBeTruthy();
});

test('a calendar block in a note shows its tasks by date and can add one', async ({ page, request }) => {
  const id = uid();
  const note = await createObject(request, 'type_note', `Trip ${id}`);
  await createObject(request, 'type_task', `Book hotel ${id}`, { context: note.id, date: isoDayStr() });
  await page.goto(`/o/${note.id}`);
  await (await editor(page)).click();
  await page.keyboard.type('/calendar');
  await page.locator('.bn-suggestion-menu-item', { hasText: 'Calendar' }).first().click();
  const cal = page.locator('[data-month-calendar]');
  await expect(cal.locator(`[data-cal-day="${isoDayStr()}"]`)).toContainText(`Book hotel ${id}`);
  await cal.locator(`[data-cal-day="${isoDayStr()}"] button[aria-label^="Add a task"]`).click({ force: true });
  await cal.getByRole('textbox', { name: /New task for/ }).fill(`Pack bags ${id}`);
  await page.keyboard.press('Enter');
  await expect(cal.locator(`[data-cal-day="${isoDayStr()}"]`)).toContainText(`Pack bags ${id}`);
  await saveNow(page);
  await page.reload();
  await expect(page.locator('[data-month-calendar]')).toBeVisible();
  await expect(page.locator('[data-tasks]')).toContainText(`Pack bags ${id}`);
});

function isoDayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
