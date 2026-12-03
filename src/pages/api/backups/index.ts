import type { APIRoute } from 'astro';
import { writeBackup } from '../../../lib/backup';

/** "Back up now" on the Export page. */
export const POST: APIRoute = async ({ redirect }) => {
  const key = await writeBackup();
  return redirect(`/export?notice=${encodeURIComponent(`Backup saved: ${key.split('/').pop()}`)}`, 303);
};
