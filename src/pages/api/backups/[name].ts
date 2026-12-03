import type { APIRoute } from 'astro';
import { BACKUP_PREFIX, serveFile } from '../../../lib/files';

/** Download one stored backup by name (kb-<timestamp>.json). */
export const GET: APIRoute = async ({ params, request }) => {
  const name = params.name ?? '';
  if (!/^kb-[\dT-]+\.json$/.test(name)) return new Response('Not found', { status: 404 });
  return serveFile(`${BACKUP_PREFIX}${name}`, request);
};
