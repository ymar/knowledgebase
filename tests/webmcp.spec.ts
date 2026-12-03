import { test, expect, uid } from './helpers';

type Tool = { name: string; description: string; annotations?: { readOnlyHint?: boolean }; execute: (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }> };

test.beforeEach(async ({ page }) => {
  // A browser that offers the Web Model Context API: it just collects the tools the page registers.
  await page.addInitScript(() => {
    const tools: unknown[] = [];
    Object.defineProperty(navigator, 'modelContext', { value: { registerTool: (t: unknown) => tools.push(t) }, configurable: true });
    (window as unknown as { __tools: unknown[] }).__tools = tools;
  });
});

const call = (page: import('@playwright/test').Page, name: string, args: Record<string, unknown> = {}) =>
  page.evaluate(async ([n, a]) => {
    const tool = (window as unknown as { __tools: Tool[] }).__tools.find((t) => t.name === n)!;
    const r = await tool.execute(a as Record<string, unknown>);
    return { text: r.content[0].text, error: !!r.isError };
  }, [name, args] as const);

test('the page registers its tools with the browser', async ({ page }) => {
  await page.goto('/tasks');
  const tools = await page.evaluate(() => (window as unknown as { __tools: Tool[] }).__tools.map((t) => ({ name: t.name, readOnly: !!t.annotations?.readOnlyHint })));
  expect(tools.map((t) => t.name)).toEqual(['search', 'list_tasks', 'add_task', 'complete_task', 'capture', 'open_page', 'undo_last']);
  expect(tools.filter((t) => t.readOnly).map((t) => t.name)).toEqual(['search', 'list_tasks']);
});

test('an agent can add, list, tick and search through the tools', async ({ page }) => {
  const id = uid();
  await page.goto('/tasks');
  const added = await call(page, 'add_task', { title: `Agent task ${id} !!`, date: new Date().toISOString().slice(0, 10) });
  expect(added.error).toBe(false);
  expect(added.text).toContain(`Added task "Agent task ${id}"`);
  const taskId = added.text.match(/id (\w+)/)![1];

  const listed = await call(page, 'list_tasks', { scope: 'today' });
  expect(listed.text).toContain(`Agent task ${id}`);
  expect((await call(page, 'search', { query: `Agent task ${id}` })).text).toContain(`id ${taskId}`);

  expect((await call(page, 'complete_task', { id: taskId })).text).toBe('Done.');
  expect((await call(page, 'list_tasks', { scope: 'today' })).text).toContain(`[x] Agent task ${id}`);
});

test('capture, undo, bad input and navigation', async ({ page }) => {
  const id = uid();
  await page.goto('/tasks');
  expect((await call(page, 'capture', { text: `From an agent ${id}` })).error).toBe(false);
  await page.goto('/');
  await expect(page.locator('.bn-editor')).toContainText(`From an agent ${id}`);

  expect(await call(page, 'add_task', { title: '  ' })).toMatchObject({ error: true });
  expect(await call(page, 'complete_task', { id: 'nope' })).toMatchObject({ error: true });
  expect(await call(page, 'open_page', { page: 'secrets' })).toMatchObject({ error: true });
  await call(page, 'open_page', { page: 'goals' });
  await expect(page).toHaveURL(/\/goals$/);
});

test('without the Web Model Context API nothing changes', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://localhost:4321/tasks');
  expect(await page.evaluate(() => 'modelContext' in navigator)).toBe(false);
  expect(errors).toEqual([]);
  await ctx.close();
});
