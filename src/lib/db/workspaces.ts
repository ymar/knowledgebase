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

/** Accent presets: [light, dark] primary colors. 'ink' is the default near-black (near-white in dark). */
export const ACCENTS: Record<string, { label: string; light: string; dark: string }> = {
  ink: { label: 'Ink', light: '#1c1917', dark: '#f5f5f4' },
  amber: { label: 'Amber', light: '#b45309', dark: '#f59e0b' },
  blue: { label: 'Blue', light: '#1d4ed8', dark: '#60a5fa' },
  green: { label: 'Green', light: '#047857', dark: '#34d399' },
  rose: { label: 'Rose', light: '#be123c', dark: '#fb7185' },
  violet: { label: 'Violet', light: '#6d28d9', dark: '#a78bfa' },
};

export interface WorkspaceSettings {
  /** Hours of work a day holds, for the capacity readouts. */
  day_hours: number;
  /** A key of ACCENTS. */
  accent: string;
  /** Posts a week to aim for, per social platform. */
  social_targets: Record<string, number>;
}
const DEFAULT_SETTINGS: WorkspaceSettings = { day_hours: 8, accent: 'ink', social_targets: {} };

/** A workspace's settings (migration 0018). Before that migration runs, the defaults. */
export async function getWorkspaceSettings(ws: string): Promise<WorkspaceSettings> {
  try {
    const r = await db().prepare('SELECT settings FROM workspaces WHERE id = ?').bind(ws).first<{ settings: string }>();
    const s = r ? (JSON.parse(r.settings) as Partial<WorkspaceSettings>) : {};
    const hours = Number(s.day_hours);
    return {
      day_hours: Number.isFinite(hours) && hours > 0 && hours <= 24 ? hours : DEFAULT_SETTINGS.day_hours,
      accent: typeof s.accent === 'string' && ACCENTS[s.accent] ? s.accent : DEFAULT_SETTINGS.accent,
      social_targets: Object.fromEntries(Object.entries(s.social_targets ?? {}).filter(([, n]) => Number.isInteger(n) && n > 0 && n <= 50)),
    };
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

export async function setAccent(ws: string, accent: string): Promise<void> {
  if (!ACCENTS[accent]) return;
  try {
    await db().prepare("UPDATE workspaces SET settings = json_set(settings, '$.accent', ?) WHERE id = ?").bind(accent, ws).run();
  } catch {
    /* before migration 0018 */
  }
}

/** Sets a platform's weekly post target (0 clears it). */
export async function setSocialTarget(ws: string, platform: string, n: number): Promise<void> {
  const current = (await getWorkspaceSettings(ws)).social_targets;
  const next = { ...current };
  if (Number.isInteger(n) && n > 0 && n <= 50) next[platform] = n;
  else delete next[platform];
  try {
    await db().prepare("UPDATE workspaces SET settings = json_set(settings, '$.social_targets', json(?)) WHERE id = ?").bind(JSON.stringify(next), ws).run();
  } catch {
    /* before migration 0018 */
  }
}
