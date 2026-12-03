/**
 * The Worker entry: Astro handles requests; a daily cron (wrangler.jsonc `triggers.crons`) writes a
 * database backup to R2. (Not `src/fetch.ts`: that filename is reserved in Astro 7.)
 */
import { handle } from '@astrojs/cloudflare/handler';
import { writeBackup } from './lib/backup';

export default {
  fetch: handle,
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(writeBackup());
  },
} satisfies ExportedHandler<Env>;
