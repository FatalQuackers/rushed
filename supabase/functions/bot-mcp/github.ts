// Reading and saving code on GitHub
import { parse as parseJs } from 'npm:acorn@8.15.0';
import { env, type Founder } from './core.ts';
import { SECRET } from './patterns.ts';

export const REPO = 'FatalQuackers/rushed';
export const BRANCHES = ['bot', 'main'];
// ---------- GitHub ----------
export class Oops extends Error {}
// Finds the key even if quotes, spaces or a "NAME=" were pasted along with it
function savedKey() {
  const raw = env('RUSHED_GITHUB_TOKEN');
  if (!raw) return '';
  const key = raw.replace(/\s+/g, '').match(/github_pat_\w+|gh[pousr]_\w+/)?.[0];
  if (!key) throw new Oops(`What's saved as RUSHED_GITHUB_TOKEN isn't a GitHub key. Keys start with github_pat_, so something else was pasted (${raw.length} characters). Copy the key again with GitHub's copy button and save it over this one.`);
  if (key.startsWith('github_pat_') && key.length < 80) throw new Oops(`Only part of the GitHub key was saved (${key.length} characters, it should be about 93). Copy it again with GitHub's copy button and save it over this one.`);
  return key;
}
export async function gh(path: string, method = 'GET', body?: unknown) {
  const tok = savedKey();
  if (!tok && method !== 'GET') throw new Oops('Code editing is not switched on yet. A Founder needs to add RUSHED_GITHUB_TOKEN to the Supabase Edge Function secrets.');
  const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    method,
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'rushed-bot-mcp', 'X-GitHub-Api-Version': '2022-11-28', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.ok) return res.json();
  const msg = (await res.json().catch(() => ({}))).message || '';
  if (res.status === 401) throw new Oops('GitHub no longer accepts the saved RUSHED_GITHUB_TOKEN. The key was probably regenerated, deleted or has expired after it was saved. Save the newest one in Supabase.');
  if (res.status === 403 || res.status === 429) throw new Oops(tok ? `GitHub refused that: ${msg}` : 'GitHub is limiting requests because no RUSHED_GITHUB_TOKEN is saved yet. Try later, or add the token.');
  if (res.status === 404) throw new Oops('Not found on GitHub. Check the path and branch.');
  if (res.status === 422 || res.status === 409) throw new Oops('Someone else changed the code at the same moment. Read the file again and retry.');
  throw new Oops(`GitHub error ${res.status}: ${msg}`);
}
export const branchOf = (b: unknown) => { if (!BRANCHES.includes(String(b))) throw new Oops('branch must be "bot" (the Discord bots) or "main" (the website).'); return String(b); };
export function pathOf(p: unknown) {
  const s = String(p ?? '').replace(/^\.?\//, '');
  if (!s || s.length > 300 || /[\\\0-\x1f]/.test(s) || s.split('/').some(x => !x || x === '.' || x === '..')) throw new Oops(`"${s}" is not a valid file path.`);
  return s;
}
function writable(p: string) {
  const name = p.split('/').pop()!.toLowerCase();
  if (/^(\.git|\.github|node_modules)(\/|$)/i.test(p) || (name.startsWith('.env') && name !== '.env.example')) throw new Oops(`${p} can't be changed from here.`);
  return p;
}
export const TEXT = /\.(m?js|cjs|ts|json|html?|css|md|txt|sql|ya?ml|svg|xml|example)$|(^|\/)\.(gitignore|env\.example)$/i;
type Item = { path: string; type: string; sha: string; size?: number; mode: string };
export async function tree(ref: string): Promise<Item[]> {
  const t = await gh(`git/trees/${ref}?recursive=1`);
  return t.tree.filter((x: Item) => x.type === 'blob');
}
export async function blob(sha1: string) {
  const b = await gh(`git/blobs/${sha1}`);
  return new TextDecoder().decode(Uint8Array.from(atob(b.content.replace(/\s/g, '')), c => c.charCodeAt(0)));
}
const head = async (branch: string) => (await gh(`git/ref/heads/${branch}`)).object.sha as string;

function checkCode(path: string, text: string) {
  if (SECRET.test(text)) throw new Oops(`${path} looks like it contains a token or key. This repo is public, so keep secrets in the host's .env instead.`);
  if (/\.json$/i.test(path)) { try { JSON.parse(text); } catch (e) { throw new Oops(`${path} would not be valid JSON: ${(e as Error).message}`); } }
  if (/\.(m?js|cjs)$/i.test(path)) {
    const opts = { ecmaVersion: 'latest', allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true } as const;
    try { parseJs(text, { ...opts, sourceType: 'module' }); }
    catch (e) { try { parseJs(text, { ...opts, sourceType: 'script' }); } catch { throw new Oops(`${path} would have a code mistake: ${(e as Error).message}. Nothing was saved.`); } }
  }
}

export async function editCode(a: any, me: Founder): Promise<{ sha: string; done: string[] } | null> {
  const branch = branchOf(a.branch);
  const message = String(a.message || '').trim().slice(0, 200);
  if (!message) throw new Oops('Add a short message saying what changed.');
  if (!Array.isArray(a.changes) || !a.changes.length || a.changes.length > 30) throw new Oops('Send 1 to 30 changes.');
  const base = await head(branch);
  const files = new Map((await tree(base)).map(f => [f.path, f]));
  const entries: unknown[] = [], done: string[] = [], seen = new Set<string>();
  for (const c of a.changes) {
    const path = writable(pathOf(c.path)), old = files.get(path);
    // The editor sends the version it opened, so nobody's newer work is overwritten
    if (c.base_sha !== undefined && c.base_sha !== (old?.sha ?? null)) throw new Oops(`${path} was changed by someone else since you opened it. Nothing was saved. Copy your changes, reopen the file and try again.`);
    if (seen.has(path)) throw new Oops(`${path} is listed twice. Put all its edits in one change.`);
    seen.add(path);
    if ([c.delete === true, typeof c.content === 'string', Array.isArray(c.edits)].filter(Boolean).length !== 1) throw new Oops(`${path}: use exactly one of edits, content or delete.`);
    if (c.delete === true) {
      if (!old) throw new Oops(`${path} doesn't exist.`);
      entries.push({ path, mode: old.mode, type: 'blob', sha: null });
      done.push(`deleted ${path}`);
      continue;
    }
    let text: string;
    if (Array.isArray(c.edits)) {
      if (!old) throw new Oops(`${path} doesn't exist. Use content to create it.`);
      text = await blob(old.sha);
      const crlf = text.includes('\r\n');
      if (crlf) text = text.replaceAll('\r\n', '\n');
      for (const e of c.edits) {
        const from = String(e.old_text ?? '').replaceAll('\r\n', '\n'), to = String(e.new_text ?? '').replaceAll('\r\n', '\n');
        const n = from ? text.split(from).length - 1 : 0;
        if (n !== 1) throw new Oops(`${path}: old_text was found ${n} times, it must match exactly once. Nothing was saved.`);
        const i = text.indexOf(from);
        text = text.slice(0, i) + to + text.slice(i + from.length);
      }
      if (crlf) text = text.replaceAll('\n', '\r\n');
    } else {
      if (!TEXT.test(path)) throw new Oops(`${path}: only text and code files can be created here.`);
      text = c.content;
    }
    if (text.length > 1_000_000) throw new Oops(`${path} is too big.`);
    checkCode(path, text);
    entries.push({ path, mode: old?.mode || '100644', type: 'blob', content: text });
    done.push(`${old ? 'changed' : 'created'} ${path}`);
  }
  const baseTree = (await gh(`git/commits/${base}`)).tree.sha;
  const t = await gh('git/trees', 'POST', { base_tree: baseTree, tree: entries });
  if (t.sha === baseTree) return null;
  const commit = await gh('git/commits', 'POST', { message: `${message}\n\nMade with ${me.via} by ${me.username}`, tree: t.sha, parents: [base] });
  await gh(`git/refs/heads/${branch}`, 'PATCH', { sha: commit.sha, force: false });
  return { sha: commit.sha as string, done };
}

