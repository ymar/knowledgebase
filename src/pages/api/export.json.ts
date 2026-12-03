import type { APIRoute } from 'astro';
import { exportJson } from '../../lib/backup';

/** Everything in the database (trash included) plus the list of stored files. */
export const GET: APIRoute = async () => {
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(await exportJson(), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="kb-export-${stamp}.json"`,
      'cache-control': 'no-store',
    },
  });
};
