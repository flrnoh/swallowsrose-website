// Called once a day by Vercel Cron (vercel.json), which sends CRON_SECRET as a
// bearer token. Without the secret nothing runs.
import type { APIRoute } from 'astro';
import { json } from '../../../lib/crew';
import { sendFollowUpReminders } from '../../../lib/reminders';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return json({ error: 'Kein Zugriff' }, 401);
  const result = await sendFollowUpReminders();
  return json(result, result.failed ? 500 : 200);
};
