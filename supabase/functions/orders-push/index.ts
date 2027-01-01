// For the app's Notifications settings: hands out the public key and sends a test to the signed-in person's own devices.
// deno-lint-ignore-file no-explicit-any
import { keys, server, test } from '../_shared/push.ts';
const cors = { 'access-control-allow-origin': 'https://orders.jamesgames.online', 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
const say = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...cors, 'content-type': 'application/json' } });
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const authorization = req.headers.get('authorization') || '', apikey = req.headers.get('apikey') || '';
  if (req.method !== 'POST' || !authorization || !apikey) return say({ error: 'Sign in first' }, 401);
  try {
    const who = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, { headers: { authorization, apikey } }); if (!who.ok) return say({ error: 'Sign in first' }, 401);
    const user = (await who.json()).id, db = server(), [me] = await db(`ord_members?user_id=eq.${encodeURIComponent(user)}&select=household_id`); if (!me) return say({ error: 'Sign in first' }, 401);
    const ask: any = await req.json().catch(() => ({}));
    if (ask?.test) return say({ results: await test(db, user, me.household_id) });
    return say({ key: (await keys(db)).public });
  } catch (e) { console.error(String((e as Error).message)); return say({ error: 'Try again' }, 500); }
});
