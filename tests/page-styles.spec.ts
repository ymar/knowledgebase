import { test, expect, createObject, objectAction, uid } from './helpers';

const open = async (page: import('@playwright/test').Page) => {
  await page.goto('/');
  await page.locator('[data-new-open]').first().click();
  await expect(page.getByRole('dialog', { name: 'New page or object' })).toBeVisible();
};

test('New: one panel creates a page with a layout, or an object of any type', async ({ page }) => {
  const id = uid();
  await open(page);
  await page.getByRole('radio', { name: /^Icebox/ }).click();
  await page.locator('[data-new-title]').fill(`Someday ${id}`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/o\//);
  await expect(page.locator('select[name=layout]#pg-layout')).toHaveValue('Icebox');
  await expect(page.locator('[data-icebox]')).toBeVisible();
  // It shows in the sidebar's Pages section.
  await expect(page.locator('[data-pages]').getByRole('link', { name: `Someday ${id}` })).toBeVisible();

  await open(page);
  await page.getByRole('radio', { name: /^Person/ }).click();
  await page.locator('[data-new-title]').fill(`Ada ${id}`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/o\//);
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(`Ada ${id}`);
  // Objects don't land in the Pages section.
  await expect(page.locator('[data-pages]').getByRole('link', { name: `Ada ${id}` })).toHaveCount(0);
});

test('Icebox: park a task, thaw it to today, drop another', async ({ page, request }) => {
  const id = uid();
  const p = await createObject(request, 'type_page', `Ideas ${id}`, { layout: 'Icebox' });
  await page.goto(`/o/${p.id}`);
  for (const t of [`Keep ${id}`, `Toss ${id}`]) {
    await page.getByLabel('Park an idea').fill(t);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-icebox]')).toContainText(t);
  }
  await expect(page.locator('[data-ice]')).toHaveCount(2);

  const keepId = (await page.locator('[data-ice]', { hasText: `Keep ${id}` }).getAttribute('data-ice'))!;
  await page.getByRole('button', { name: `Thaw “Keep ${id}” to today` }).click();
  await expect(page.locator('[data-icebox]')).not.toContainText(`Keep ${id}`);
  await expect(page.getByRole('link', { name: `Keep ${id}`, exact: true })).toBeVisible(); // now under Thawed

  await page.getByRole('button', { name: `Drop “Toss ${id}”` }).click();
  await expect(page.locator('[data-ice]')).toHaveCount(0);
  await expect(page.locator('[data-toast]')).toBeVisible();
  // Leave nothing behind: an open task dated in the past would crowd other specs' week planner.
  await objectAction(request, keepId, { _action: 'delete' });
});

test('Folder: pages nest in the sidebar, deleting it moves them out', async ({ page, request }) => {
  const id = uid();
  const f = await createObject(request, 'type_page', `Work stuff ${id}`, { layout: 'Folder' });
  await page.goto(`/o/${f.id}`);
  await expect(page.locator('[data-folder-contents]')).toBeVisible();
  await page.locator('#fc-layout').selectOption('Checklist');
  await page.getByLabel('New page in this folder').fill(`Inside ${id}`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/o\//);
  await expect(page.locator('[data-in-folder]')).toContainText(`Work stuff ${id}`);
  const folderEl = page.locator(`[data-folder="${f.id}"]`);
  await expect(folderEl.getByRole('link', { name: `Inside ${id}` })).toBeVisible();

  // A folder with pages can't turn into another layout.
  await page.goto(`/o/${f.id}`);
  await page.locator('#pg-layout').selectOption('Document');
  await expect(page.getByRole('status')).toContainText('Move the pages out');
  await expect(page.locator('#pg-layout')).toHaveValue('Folder');

  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Delete folder' }).click();
  await expect(page).toHaveURL(/\/t\/page/);
  await expect(page.locator('[data-pages]').getByRole('link', { name: `Inside ${id}` })).toBeVisible();
  await expect(page.locator(`[data-folder="${f.id}"]`)).toHaveCount(0);
});

test('Social page: its own posts move through the stages', async ({ page, request }) => {
  const id = uid();
  const p = await createObject(request, 'type_page', `Launch ${id}`, { layout: 'Social' });
  await page.goto(`/o/${p.id}`);
  await page.getByLabel('New post idea').fill(`Teaser ${id}`);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-stage="Idea"]')).toContainText(`Teaser ${id}`);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/prop') && r.ok()),
    page.getByLabel(`Stage of Teaser ${id}`).selectOption('Draft'),
  ]);
  await expect(page.locator('[data-stage="Draft"]')).toContainText(`Teaser ${id}`);
  await expect(page.locator('[data-stage="Idea"]')).not.toContainText(`Teaser ${id}`);
});

test('the layout can be changed after creation, keeping the page', async ({ page, request }) => {
  const id = uid();
  const p = await createObject(request, 'type_page', `Shape ${id}`, { layout: 'Document' });
  await page.goto(`/o/${p.id}`);
  await page.locator('#pg-layout').selectOption('Icebox');
  await expect(page.locator('[data-icebox]')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(`Shape ${id}`);
  await page.locator('#pg-layout').selectOption('Document');
  await expect(page.locator('[data-icebox]')).toHaveCount(0);
});
