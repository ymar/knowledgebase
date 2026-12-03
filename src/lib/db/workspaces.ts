import { db } from './index';
import { freeSlug } from './types';
import { DEFAULT_TYPES } from '../default-types';
import { slugify } from '../type-form';

export interface Workspace {
  id: string;
  name: string;
  color: string;
  sort_order: number;
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const { results } = await db()
    .prepare('SELECT id, name, color, sort_order FROM workspaces ORDER BY sort_order, name')
    .all<Workspace>();
  return results;
}

/** Creates a workspace and, in the same batch, its own copies of the starter types. */
export async function createWorkspace(id: string, name: string, color: string): Promise<void> {
  const d = db();
  const suffix = slugify(name) || 'space';
  const typeRows = await Promise.all(
    DEFAULT_TYPES.map(async (t) => ({ ...t, slug: await freeSlug(`${t.slug}-${suffix}`) })),
  );
  // Relations between starters (a Goal's "Part of") point at this workspace's own copies.
  const slugMap = new Map(DEFAULT_TYPES.map((t, i) => [t.slug, typeRows[i].slug]));
  for (const t of typeRows) t.properties = t.properties.map((p) => (p.target && slugMap.has(p.target) ? { ...p, target: slugMap.get(p.target) } : p));
  await d.batch([
    d
      .prepare(
        `INSERT INTO workspaces (id, name, color, sort_order, created_at)
         VALUES (?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM workspaces), ?)`,
      )
      .bind(id, name, color, new Date().toISOString()),
    ...typeRows.map((t) =>
      d
        .prepare(
          `INSERT INTO types (id, workspace_id, name, slug, icon, color, properties, sort_order, template, enabled, day_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 1, ?)`,
        )
        .bind(`${t.id}__${id}`, id, t.name, t.slug, t.icon, t.color, JSON.stringify(t.properties), t.sort, t.dayKey ?? null),
    ),
  ]);
}

export async function updateWorkspace(id: string, name: string, color: string): Promise<void> {
  await db().prepare('UPDATE workspaces SET name = ?, color = ? WHERE id = ?').bind(name, color, id).run();
}

export interface WorkspaceSettings {
  /** Hours of work a day holds, for the capacity readouts. */
  day_hours: number;
}
const DEFAULT_SETTINGS: WorkspaceSettings = { day_hours: 8 };

/** A workspace's settings (migration 0018). Before that migration runs, the defaults. */
export async function getWorkspaceSettings(ws: string): Promise<WorkspaceSettings> {
  try {
    const r = await db().prepare('SELECT settings FROM workspaces WHERE id = ?').bind(ws).first<{ settings: string }>();
    const s = r ? (JSON.parse(r.settings) as Partial<WorkspaceSettings>) : {};
    const hours = Number(s.day_hours);
    return { ...DEFAULT_SETTINGS, day_hours: Number.isFinite(hours) && hours > 0 && hours <= 24 ? hours : DEFAULT_SETTINGS.day_hours };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function setDayHours(ws: string, hours: number): Promise<void> {
  if (!(hours > 0 && hours <= 24)) return;
  try {
    await db().prepare("UPDATE workspaces SET settings = json_set(settings, '$.day_hours', ?) WHERE id = ?").bind(hours, ws).run();
  } catch {
    /* before migration 0018 there is no settings column; nothing to save into */
  }
}
