// Shared pieces: settings, replies, database and who is a Founder
export const env = (k: string) => (Deno.env.get(k) || '').trim();
export const SB = env('SUPABASE_URL').replace(/\/+$/, '');
export const KEY = (() => {
  try {
    const all = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}');
    const first = all.default || Object.values(all)[0];
    if (first) return String(first);
  } catch { /* fall through to the older key */ }
  return env('SUPABASE_SERVICE_ROLE_KEY');
})();
export const SITE = 'https://rushedstudio.xyz';
export const SELF = `${SB}/functions/v1/bot-mcp`;

export const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, accept, apikey, last-event-id, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Expose-Headers': 'WWW-Authenticate' };
export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
export const oauthError = (error: string, error_description: string, status = 400) => json({ error, error_description }, status);

// ---------- small helpers ----------
export const enc = new TextEncoder();
export const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const sha = async (s: string) => b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))));
export const random = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
export const inS = (s: number) => new Date(Date.now() + s * 1000).toISOString();

export async function db(path: string, method = 'GET', body?: unknown, prefer = 'return=representation') {
  const res = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: KEY, ...(KEY.startsWith('sb_') ? {} : { Authorization: `Bearer ${KEY}` }), 'Content-Type': 'application/json', Prefer: prefer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) { console.error('db', res.status, text.slice(0, 200)); throw new Error('The database did not answer properly. Try again.'); }
  return text ? JSON.parse(text) : null;
}
export const q = encodeURIComponent;

// via: what made the request, shown in the saved change
export type Founder = { id: string; username: string; via: string };
export async function founder(userId: string, via = 'the bot site'): Promise<Founder | null> {
  const [p] = await db(`profiles?id=eq.${q(userId)}&role=eq.founder&status=eq.approved&select=id,username`);
  return p ? { ...p, via } : null;
}

// A Founder using the bot site itself, checked with their own site login
export async function siteFounder(req: Request): Promise<Founder | null> {
  if (req.headers.get('origin') !== SITE) return null;
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const who = jwt ? await fetch(`${SB}/auth/v1/user`, { headers: { apikey: KEY, Authorization: `Bearer ${jwt}` } }) : null;
  const user = who?.ok ? await who.json() : null;
  return user?.id ? founder(user.id) : null;
}
