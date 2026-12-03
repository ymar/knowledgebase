import { test, expect, createObject, editor, mcp, saveNow, uid } from './helpers';

test('a task made in a note is linked to that note', async ({ page, request }) => {
  const id = uid();
  const note = await createObject(request, 'type_note', `Research ${id}`);
  await page.goto(`/o/${note.id}`);
  await (await editor(page)).click();
  await page.keyboard.type(`() Read the paper ${id}`);
  await page.keyboard.press('Enter');
  await expect(page.locator('.bn-editor [data-mention]', { hasText: `Read the paper ${id}` })).toBeVisible();
  await saveNow(page);
  await page.reload();
  await expect(page.locator('[data-tasks]')).toContainText(`Read the paper ${id}`);
});

test('the Context field searches every object and keeps old links', async ({ page, request }) => {
  const id = uid();
  const book = await createObject(request, 'type_book', `Deep Work ${id}`);
  const task = await createObject(request, 'type_task', `Summarise chapter ${id}`);
  await page.goto(`/o/${task.id}`);
  const box = page.getByRole('combobox', { name: 'Add to Context' });
  await box.fill(`Deep Work ${id}`);
  await page.locator('[role=option]', { hasText: `Deep Work ${id}` }).click();
  await expect(page.locator('[data-multi-rel="p_context"] [data-chip]')).toContainText(`Deep Work ${id}`);
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-multi-rel="p_context"] [data-chip]')).toContainText(`Deep Work ${id}`);
  // The book lists the task.
  await page.goto(`/o/${book.id}`);
  await expect(page.locator('[data-tasks]')).toContainText(`Summarise chapter ${id}`);

  // The chip comes from the linked value itself, not from a list of recent objects.
  await page.goto(`/o/${task.id}`);
  await expect(page.locator('[data-multi-rel="p_context"] [data-chip]')).toContainText(`Deep Work ${id}`);
});

test('link an existing task from a note', async ({ page, request }) => {
  const id = uid();
  const note = await createObject(request, 'type_weblink', `Article ${id}`);
  await createObject(request, 'type_task', `Reply to author ${id}`);
  await page.goto(`/o/${note.id}`);
  const box = page.getByRole('combobox', { name: 'Link an existing task' });
  await box.fill(`Reply to author ${id}`);
  await page.locator('[role=option]', { hasText: `Reply to author ${id}` }).click();
  await expect(page).toHaveURL(new RegExp(`/o/${note.id}`));
  await expect(page.locator('[data-tasks]')).toContainText(`Reply to author ${id}`);
  // Keyboard: Enter picks, never submits an empty form.
  const t2 = await createObject(request, 'type_task', `Second ${id}`);
  await box.fill(`Second ${id}`);
  await expect(page.locator('[role=option]', { hasText: `Second ${id}` })).toBeVisible();
  await box.press('Enter');
  await expect(page.locator('[data-tasks]')).toContainText(`Second ${id}`);
  expect(await mcp(request, 'get_object', { id: t2.id })).toContain(`Context: Article ${id}`);
});
