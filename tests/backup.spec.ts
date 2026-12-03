import { test, expect, createObject, uid } from './helpers';

test('Back up now stores a full export in R2 that can be downloaded', async ({ page, request }) => {
  const id = uid();
  await createObject(request, 'type_note', `Backed up ${id}`);
  await page.goto('/export');
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByRole('status')).toContainText('Backup saved: kb-');
  const link = page.locator('[data-backups] a').first();
  const href = await link.getAttribute('href');
  expect(href).toMatch(/^\/api\/backups\/kb-[\dT-]+\.json$/);
  const data = await (await request.get(href!)).json();
  expect(data.app).toBe('cairn');
  expect(data.objects.map((o: { title: string }) => o.title)).toContain(`Backed up ${id}`);
  // Backups are not listed as uploads in the export, and only backup names are served.
  expect(data.files.some((f: { key: string }) => f.key.startsWith('_backups/'))).toBe(false);
  expect((await request.get('/api/backups/..%2F..%2Fsecret.json')).status()).toBe(404);
});
