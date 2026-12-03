import type { ObjectSummary } from '../schema';
import { db } from './index';

/** Post types are the starter 'type_post' and its per-workspace copies 'type_post__<ws>'. */
export const isPostType = (typeId: string): boolean => typeId === 'type_post' || typeId.startsWith('type_post__');
const POST_TYPE_SQL = "(o.type_id = 'type_post' OR o.type_id LIKE 'type\\_post\\_\\_%' ESCAPE '\\')";

/** Where a post is in its life. Idea and Draft sit in the pile until they get a day. */
export const STAGES = ['Idea', 'Draft', 'Scheduled', 'Posted'] as const;
export type Stage = (typeof STAGES)[number];
export const stageOf = (v: unknown): Stage => (STAGES as readonly string[]).includes(String(v)) ? (v as Stage) : 'Idea';

export interface PostInfo {
  /** The workspace's Post type id and the Platform options of it. */
  typeId: string;
  platforms: string[];
}

/** The workspace's Post type (on) and its platforms, else null (the Social page then hides itself). */
export async function postInfo(ws: string): Promise<PostInfo | null> {
  const r = await db()
    .prepare("SELECT id, properties FROM types WHERE workspace_id = ? AND enabled = 1 AND (id = 'type_post' OR id LIKE 'type\\_post\\_\\_%' ESCAPE '\\') LIMIT 1")
    .bind(ws)
    .first<{ id: string; properties: string }>();
  if (!r) return null;
  let platforms: string[] = [];
  try {
    const defs = JSON.parse(r.properties) as { key: string; options?: string[] }[];
    platforms = defs.find((d) => d.key === 'platform')?.options ?? [];
  } catch { /* keep none */ }
  return { typeId: r.id, platforms };
}

export interface Post extends ObjectSummary {
  platform: string | null;
  status: Stage;
  date: string | null;
  link: string | null;
}

const SELECT = `
  SELECT o.id, o.type_id, o.title, o.updated_at, json_extract(o.properties, '$._icon') AS icon,
         t.name AS type_name, t.slug AS type_slug, t.icon AS type_icon, t.color AS type_color,
         json_extract(o.properties, '$.platform') AS platform,
         COALESCE(json_extract(o.properties, '$.status'), 'Idea') AS status,
         json_extract(o.properties, '$.date') AS date,
         json_extract(o.properties, '$.link') AS link
  FROM objects o JOIN types t ON t.id = o.type_id`;

/** Posts dated in [from, to], by day. */
export async function postsBetween(ws: string, from: string, to: string): Promise<Post[]> {
  const { results } = await db()
    .prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${POST_TYPE_SQL}
              AND json_extract(o.properties, '$.date') BETWEEN ? AND ?
              ORDER BY json_extract(o.properties, '$.date'), o.created_at`)
    .bind(ws, from, to)
    .all<Post>();
  return results;
}

/** Ideas and drafts that have no day yet, newest first. */
export async function postPile(ws: string): Promise<Post[]> {
  const { results } = await db()
    .prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${POST_TYPE_SQL}
              AND json_extract(o.properties, '$.date') IS NULL
              AND COALESCE(json_extract(o.properties, '$.status'), 'Idea') IN ('Idea', 'Draft')
              ORDER BY o.created_at DESC LIMIT 100`)
    .bind(ws)
    .all<Post>();
  return results;
}

/** Scheduled posts whose day has passed without being marked posted: "did these go out?". */
export async function postsAwaiting(ws: string, today: string): Promise<Post[]> {
  const { results } = await db()
    .prepare(`${SELECT} WHERE o.workspace_id = ? AND o.deleted_at IS NULL AND ${POST_TYPE_SQL}
              AND json_extract(o.properties, '$.status') = 'Scheduled' AND json_extract(o.properties, '$.date') < ?
              ORDER BY json_extract(o.properties, '$.date') LIMIT 100`)
    .bind(ws, today)
    .all<Post>();
  return results;
}

export interface Tally { platform: string; target: number; posted: number; scheduled: number }

/** Per platform for the days in [from, to]: posted, scheduled and the weekly target (0 = none set). */
export function tally(platforms: string[], posts: Post[], targets: Record<string, number>): Tally[] {
  return platforms.map((platform) => ({
    platform,
    target: targets[platform] ?? 0,
    posted: posts.filter((p) => p.platform === platform && p.status === 'Posted').length,
    scheduled: posts.filter((p) => p.platform === platform && p.status === 'Scheduled').length,
  }));
}
