// Builds the static site: copies src/ into dist/, fetches live Roblox data
// for the founders and studio branches (groups + public games), and fills
// <!-- @head --> <!-- @header --> <!-- @team --> <!-- @branches --> <!-- @branch_games --> <!-- @footer -->.
import { rmSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getShareStats, drawShareImage } from './share-image.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, 'src');
const dist = join(root, 'dist');
const partialsDir = join(src, '_partials');
const VERSION = '68'; // bump to make browsers fetch fresh CSS/JS
const HIDDEN_LABEL = '__hidden__';

// Read public Supabase settings from src/dashboard/config.js so build & live site stay in sync.
const dashConfigText = existsSync(join(src, 'dashboard', 'config.js'))
  ? readFileSync(join(src, 'dashboard', 'config.js'), 'utf8')
  : '';
const SUPABASE_URL = (dashConfigText.match(/supabaseUrl\s*:\s*['"]([^'"]+)['"]/) || [])[1] || '';
const SUPABASE_ANON_KEY = (dashConfigText.match(/supabaseAnonKey\s*:\s*['"]([^'"]+)['"]/) || [])[1] || '';

const FOUNDERS = [
  { username: 'SHARKDEV_ALT2', robloxUsername: 'SHARKDEV_ALT2', role: 'Founder', branch: 'To have Fun!!', color: 'red',
    bio: 'Co-runs RUSHED and leads To have Fun!!, one of our dev groups.', fallbackUrl: 'https://www.roblox.com/search/users?keyword=SHARKDEV_ALT2' },
  { username: 'FatalQuackers', robloxUsername: 'kianmeister', role: 'Founder', branch: 'Toaster Productionz', color: 'purple',
    bio: 'Co-runs RUSHED and leads Toaster Productionz, the group behind Sunkun.', fallbackUrl: 'https://www.roblox.com/users/489642564/profile' },
];

const BRANCH_CONFIG = [
  {
    id: '35022311',
    url: 'https://www.roblox.com/communities/35022311/Toaster-Productionz#!/about',
    fallbackName: 'Toaster Productionz',
    fallbackOwner: 'FatalQuackers',
    displayOwner: 'FatalQuackers',
    fallbackDesc: 'One of the RUSHED dev groups.',
  },
  {
    id: '1054269862',
    url: 'https://www.roblox.com/communities/1054269862/To-have-Fun#!/about',
    fallbackName: 'To have Fun!!',
    fallbackOwner: 'SHARKDEV_ALT2',
    fallbackDesc: 'One of the RUSHED dev groups.',
  },
  {
    id: '947307338',
    url: 'https://www.roblox.com/communities/947307338/Mine-Ccu#!/about',
    fallbackName: 'Mine Ccu',
    fallbackOwner: 'demone9084',
    fallbackDesc: 'Partner group that publishes Throw Trident For Animals.',
  },
  {
    id: '336287683',
    url: 'https://www.roblox.com/communities/336287683/GG-Community#!/about',
    fallbackName: 'GG Community!',
    fallbackOwner: 'demone9084',
    fallbackDesc: 'Group that publishes Guess My Snack.',
  },
];

// Games published outside the branch groups (e.g. a partner's group) that should still be listed.
const EXTRA_GAMES = [
  {
    universeId: '10615385321',
    placeId: '94808001424784',
    name: '+1 Ninja Monkey Escape [W2🧑‍💻]',
    label: 'RUSHED',
    url: 'https://www.roblox.com/games/94808001424784/1-Ninja-Monkey-Escape',
  },
  {
    universeId: '9745798212',
    placeId: '139574563597312',
    name: 'Push the Rock',
    label: 'RUSHED',
    url: 'https://www.roblox.com/games/139574563597312/Push-the-Rock',
  },
];

// Braces are escaped too, so text from Roblox can never look like a {{marker}} to the page filler.
const esc = s => String(s ?? '').replace(/[&<>"'{}]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '{': '&#123;', '}': '&#125;' }[c]));
const jsonLd = data => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c').replace(/\{\{/g, '\\u007b\\u007b')}</script>`;
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const fmt = n => {
  const v = Number(n) || 0, a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
  return String(Math.round(v));
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const chunk = (arr, size) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { Accept: 'application/json', 'User-Agent': 'RUSHED-Site-Build/1.0', ...(opts.headers || {}) },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    const err = new Error(`${res.status} ${url}`);
    err.status = res.status;
    err.retryAfter = Number(res.headers.get('retry-after')) || 0;
    throw err;
  }
  return res.json();
}

let robloxFailures = 0; // lets the link preview know if some totals are missing

async function fetchRobloxJson(url, opts = {}) {
  const urls = [url];
  if (/^https:\/\/[a-z0-9-]+\.roblox\.com\//i.test(url)) {
    urls.push(url.replace(/\.roblox\.com\//i, '.roproxy.com/'));
  }
  let lastErr;
  for (let uIdx = 0; uIdx < urls.length; uIdx++) {
    const target = urls[uIdx];
    const maxAttempts = uIdx === 0 ? 3 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await fetchJson(target, opts);
      } catch (err) {
        lastErr = err;
        const status = err.status || 0;
        const retryable = status === 429 || status >= 500 || status === 0;
        if (!retryable) break;
        if (attempt < maxAttempts - 1) {
          const baseDelay = err.retryAfter > 0
            ? Math.min(err.retryAfter * 1000, 4000)
            : (status === 429 ? 600 : 350) * (attempt + 1);
          await sleep(baseDelay + Math.floor(Math.random() * 180));
        }
      }
    }
  }
  robloxFailures++;
  throw lastErr || new Error(`Failed to fetch ${url}`);
}

async function loadFoundersData() {
  const list = FOUNDERS.map(f => ({ ...f, userId: null, displayName: f.username, avatarUrl: null, bodyUrl: null, profileUrl: f.fallbackUrl }));
  try {
    const res = await fetchRobloxJson('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames: FOUNDERS.map(f => f.robloxUsername), excludeBannedUsers: false }),
    });
    const byName = new Map((res.data || []).map(u => [u.requestedUsername.toLowerCase(), u]));
    const ids = [];
    for (const f of list) {
      const hit = byName.get(f.robloxUsername.toLowerCase());
      if (hit) {
        f.userId = String(hit.id);
        f.displayName = hit.displayName || hit.name;
        f.profileUrl = `https://www.roblox.com/users/${hit.id}/profile`;
        ids.push(hit.id);
      }
    }
    if (ids.length) {
      const av = await fetchRobloxJson(`https://thumbnails.roblox.com/v1/users/avatar-bust?userIds=${ids.join(',')}&size=420x420&format=Png&isCircular=false`).catch(() => ({ data: [] }));
      const avMap = new Map((av.data || []).map(x => [String(x.targetId), x.imageUrl]));
      for (const f of list) {
        if (f.userId && avMap.get(f.userId)) f.avatarUrl = avMap.get(f.userId);
      }
      // Full-body avatar for the big founder cards
      const body = await fetchRobloxJson(`https://thumbnails.roblox.com/v1/users/avatar?userIds=${ids.join(',')}&size=720x720&format=Png&isCircular=false`).catch(() => ({ data: [] }));
      const bodyMap = new Map((body.data || []).filter(x => x.state === 'Completed').map(x => [String(x.targetId), x.imageUrl]));
      for (const f of list) {
        if (f.userId && bodyMap.get(f.userId)) f.bodyUrl = bodyMap.get(f.userId);
      }
    }
  } catch (err) {
    console.warn('[build] Could not fetch founder avatars from Roblox:', err.message);
  }
  return list;
}

async function loadGames(uids, branchName, branchUrl, branchId = null) {
  const uniqueUids = [...new Set(uids.map(String).filter(Boolean))];
  if (!uniqueUids.length) return [];
  const allGames = [];
  for (const batch of chunk(uniqueUids, 50)) {
    const idParam = batch.join(',');
    const [det, votes, thumbs, icons] = await Promise.all([
      fetchRobloxJson(`https://games.roblox.com/v1/games?universeIds=${idParam}`).catch(() => ({ data: [] })),
      fetchRobloxJson(`https://games.roblox.com/v1/games/votes?universeIds=${idParam}`).catch(() => ({ data: [] })),
      fetchRobloxJson(`https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds=${idParam}&countPerUniverse=1&defaults=true&size=768x432&format=Png&isCircular=false`).catch(() => ({ data: [] })),
      fetchRobloxJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${idParam}&size=256x256&format=Png&isCircular=false`).catch(() => ({ data: [] })),
    ]);
    const vMap = new Map((votes.data || []).map(v => [String(v.id), v]));
    const tMap = new Map((thumbs.data || []).map(t => [String(t.universeId), t.thumbnails?.[0]?.imageUrl || null]));
    const iMap = new Map((icons.data || []).map(i => [String(i.targetId), i.imageUrl || null]));
    for (const d of (det.data || [])) {
      const uid = String(d.id);
      const v = vMap.get(uid) || {};
      const up = Number(v.upVotes) || 0, down = Number(v.downVotes) || 0;
      const likePct = up + down > 0 ? Math.round((up / (up + down)) * 100) : null;
      allGames.push({
        universeId: uid,
        placeId: String(d.rootPlaceId),
        name: d.name || 'Untitled',
        description: d.description || '',
        genre: d.genre_l2 || d.genre_l1 || d.genre || 'Roblox',
        playing: Number(d.playing) || 0,
        visits: Number(d.visits) || 0,
        likePct,
        thumbUrl: tMap.get(uid) || iMap.get(uid) || null,
        iconUrl: iMap.get(uid) || null,
        url: `https://www.roblox.com/games/${d.rootPlaceId}`,
        branchName,
        branchUrl,
        branchId,
      });
    }
  }
  return allGames.sort((a, b) => b.playing - a.playing || b.visits - a.visits);
}

async function loadSupabaseSiteGames() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return { active: [], hiddenIds: new Set() };
  try {
    const rows = await fetchJson(
      `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/site_games?select=universe_id,place_id,name,label,url,genre,thumb_url&order=created_at.desc`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
    );
    if (!Array.isArray(rows)) return { active: [], hiddenIds: new Set() };
    const hiddenIds = new Set();
    const active = [];
    for (const r of rows) {
      const uid = String(r.universe_id || '');
      if (!uid) continue;
      if (r.label === HIDDEN_LABEL) {
        hiddenIds.add(uid);
      } else {
        active.push({
          universeId: uid,
          placeId: String(r.place_id || ''),
          name: r.name || 'Untitled',
          label: r.label || 'RUSHED',
          url: r.url || (r.place_id ? `https://www.roblox.com/games/${r.place_id}` : '#'),
          genre: r.genre || 'Roblox',
          thumbUrl: r.thumb_url || null,
          fromSiteGames: true,
        });
      }
    }
    return { active, hiddenIds };
  } catch (err) {
    console.warn('[build] Could not fetch dashboard site_games from Supabase:', err.message);
    return { active: [], hiddenIds: new Set() };
  }
}

async function loadExtraGames(activeDbGames, hiddenIds) {
  const dbByUid = new Map(activeDbGames.map(g => [String(g.universeId), g]));
  const seen = new Set();
  const combined = [];
  for (const x of EXTRA_GAMES) {
    const uid = String(x.universeId);
    if (!uid || hiddenIds.has(uid) || seen.has(uid)) continue;
    seen.add(uid);
    const override = dbByUid.get(uid);
    combined.push({
      ...x,
      label: (override && override.label) || x.label || 'RUSHED',
      fromSiteGames: false,
    });
  }
  for (const x of activeDbGames) {
    const uid = String(x.universeId);
    if (!uid || hiddenIds.has(uid) || seen.has(uid)) continue;
    seen.add(uid);
    combined.push(x);
  }
  if (!combined.length) return [];

  const out = [];
  for (const batch of chunk(combined, 50)) {
    const liveGames = await loadGames(batch.map(x => String(x.universeId)), 'RUSHED', '', null).catch(err => {
      console.warn('[build] Could not batch-fetch extra games:', err.message);
      return [];
    });
    const liveMap = new Map(liveGames.map(g => [String(g.universeId), g]));
    for (const x of batch) {
      const uid = String(x.universeId);
      const live = liveMap.get(uid);
      if (live) {
        out.push({
          ...live,
          branchName: x.label || 'RUSHED',
          branchUrl: x.url || live.url,
          thumbUrl: live.thumbUrl || x.thumbUrl || null,
          fromSiteGames: !!x.fromSiteGames,
          branchId: null,
        });
      } else {
        console.warn(`[build] Using fallback data for extra game ${uid}`);
        out.push({
          universeId: uid,
          placeId: x.placeId || '',
          name: x.name || 'Untitled',
          genre: x.genre || 'Roblox',
          playing: 0,
          visits: 0,
          likePct: null,
          thumbUrl: x.thumbUrl || null,
          iconUrl: null,
          url: x.url,
          branchName: x.label || 'RUSHED',
          branchUrl: x.url,
          fromSiteGames: !!x.fromSiteGames,
          branchId: null,
        });
      }
    }
  }
  return out;
}

// Groups come from the dashboard (Supabase site_groups). BRANCH_CONFIG is only used if that can't be reached,
// and for each group's fallback text.
async function loadBranchConfig() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return BRANCH_CONFIG;
  try {
    const rows = await fetchJson(
      `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/site_groups?select=group_id,name,owner,description,url,icon_url&order=created_at.asc`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
    );
    if (!Array.isArray(rows)) throw new Error('unexpected answer');
    return rows.map(r => {
      const id = String(r.group_id);
      const known = BRANCH_CONFIG.find(b => b.id === id) || {};
      const desc = (r.description || '').trim();
      return {
        id,
        url: /^https:\/\/www\.roblox\.com\//.test(r.url || '') ? r.url : `https://www.roblox.com/communities/${id}`,
        fallbackName: r.name || known.fallbackName || `Group ${id}`,
        fallbackOwner: r.owner || known.fallbackOwner || '',
        displayOwner: (r.owner || '').trim() || undefined,
        fallbackDesc: known.fallbackDesc || 'One of the RUSHED dev groups.',
        fixedDesc: desc || undefined,
        fallbackIconUrl: /^https:\/\//i.test(r.icon_url || '') ? r.icon_url : null,
      };
    });
  } catch (err) {
    console.warn('[build] Could not load site_groups, using the built-in group list:', err.message);
    return BRANCH_CONFIG;
  }
}

async function loadBranchesData(hiddenIds) {
  const configs = await loadBranchConfig();
  if (!configs.length) return [];

  // Batch ALL group icons in one thumbnails request (chunked by 100 for safety).
  const iconMap = new Map();
  for (const idBatch of chunk(configs.map(c => c.id), 100)) {
    const ic = await fetchRobloxJson(
      `https://thumbnails.roblox.com/v1/groups/icons?groupIds=${idBatch.join(',')}&size=150x150&format=Png&isCircular=false`
    ).catch(err => {
      console.warn('[build] Could not batch-fetch group icons:', err.message);
      return { data: [] };
    });
    for (const item of (ic?.data || [])) {
      if (item?.targetId && item?.imageUrl && /^https:\/\//i.test(item.imageUrl)) {
        iconMap.set(String(item.targetId), item.imageUrl);
      }
    }
  }

  const out = [];
  for (let i = 0; i < configs.length; i++) {
    if (i > 0) await sleep(160);
    const cfg = configs[i];
    const branch = {
      id: cfg.id,
      url: cfg.url,
      name: cfg.fallbackName,
      owner: cfg.fallbackOwner,
      description: cfg.fixedDesc || cfg.fallbackDesc,
      members: null,
      iconUrl: iconMap.get(cfg.id) || cfg.fallbackIconUrl || null,
      games: [],
    };
    const [g, gm] = await Promise.all([
      fetchRobloxJson(`https://groups.roblox.com/v1/groups/${cfg.id}`).catch(err => {
        console.warn(`[build] Could not fetch group info for ${cfg.id}:`, err.message);
        return null;
      }),
      fetchRobloxJson(`https://games.roblox.com/v2/groups/${cfg.id}/games?accessFilter=Public&limit=50&sortOrder=Desc`).catch(err => {
        console.warn(`[build] Could not fetch group games for ${cfg.id}:`, err.message);
        return { data: [] };
      }),
    ]);
    if (g?.name) branch.name = g.name;
    if (cfg.displayOwner) branch.owner = cfg.displayOwner;
    else if (g?.owner?.username) branch.owner = g.owner.username;
    if (!cfg.fixedDesc && g?.description && g.description.trim()) branch.description = g.description.trim();
    if (typeof g?.memberCount === 'number') branch.members = g.memberCount;

    const uids = (gm?.data || [])
      .map(x => String(x.id))
      .filter(uid => uid && !hiddenIds.has(uid));
    if (uids.length) {
      branch.games = (await loadGames(uids, branch.name, branch.url, branch.id).catch(err => {
        console.warn(`[build] Could not fetch game details for group ${cfg.id}:`, err.message);
        return [];
      })).filter(game => !hiddenIds.has(game.universeId));
    }
    out.push(branch);
  }
  return out;
}

function renderTeamHtml(founders) {
  return `<div class="fcards">
${founders.map(f => {
    const pic = f.bodyUrl || f.avatarUrl;
    return `  <article class="fcard fcard-${esc(f.color || 'red')}">
    <div class="fcard-text">
      <span class="fcard-role">${esc(f.role)}</span>
      <h3>${esc(f.username)}</h3>
      <p class="fcard-meta">Leads ${esc(f.branch)}</p>
      ${f.bio ? `<p class="fcard-bio">${esc(f.bio)}</p>` : ''}
    </div>
    ${pic ? `<img class="fcard-pose${f.bodyUrl ? '' : ' is-bust'}" src="${esc(pic)}" alt="${esc(f.username)}'s Roblox avatar" loading="lazy" decoding="async">`
          : `<span class="fcard-initial" aria-hidden="true">${esc(f.username.charAt(0).toUpperCase())}</span>`}
    <a class="fcard-go" href="${esc(f.profileUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(f.username)} on Roblox"><span aria-hidden="true">→</span></a>
  </article>`;
  }).join('\n')}
</div>`;
}

function renderGameCard(g) {
  return `<article class="bgame-card" data-universe-id="${esc(g.universeId)}"${g.fromSiteGames ? ' data-site-game="1"' : ''}${g.branchId ? ` data-branch-id="${esc(g.branchId)}"` : ''}>
  <a class="bgame-thumb" href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">
    ${g.thumbUrl ? `<img src="${esc(g.thumbUrl)}" alt="${esc(g.name)}" loading="lazy">` : `<div class="bgame-placeholder">${esc(g.name)}</div>`}
  </a>
  <div class="bgame-body">
    <div class="bgame-top">
      <span class="bgame-branch">${esc(g.branchName)}</span>
      <span class="bgame-genre">${esc(g.genre)}</span>
    </div>
    <h3><a data-game-name href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">${esc(g.name)}</a></h3>
    <div class="bgame-stats">
      <span><b data-game-playing>${fmt(g.playing)}</b> Playing</span>
      <span><b data-game-visits>${fmt(g.visits)}</b> Visits</span>
      ${g.likePct != null ? `<span><b>${g.likePct}%</b> Likes</span>` : ''}
    </div>
    <a class="btn-outline" href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">Play on Roblox</a>
    ${g.placeId ? `<a class="text-link" href="{{root}}games/${esc(g.placeId)}/">About ${esc(g.name)}</a>` : ''}
  </div>
</article>`;
}

function renderBranchesHtml(branches) {
  return `<div class="branches-stack">
${branches.map(b => `  <section class="branch-card" id="branch-${esc(b.id)}" data-branch-id="${esc(b.id)}">
    <div class="branch-head">
      <div class="branch-id">
        ${b.iconUrl ? `<img class="branch-icon" src="${esc(b.iconUrl)}" alt="${esc(b.name)} logo" loading="lazy">` : `<div class="branch-icon branch-icon-fallback">${esc(b.name.charAt(0))}</div>`}
        <div>
          <span class="branch-tag">RUSHED branch · Group #${esc(b.id)}</span>
          <h2>${esc(b.name)}</h2>
          <p class="branch-desc">${esc(b.description)}</p>
        </div>
      </div>
      <div class="branch-side">
        <div class="branch-metrics">
          <span><b data-branch-members>${b.members != null ? b.members.toLocaleString() : '—'}</b> Members</span>
          <span data-branch-games-metric><b data-branch-games-count>${b.games.length}</b> Public ${b.games.length === 1 ? 'Game' : 'Games'}</span>
          <span><b>@${esc(b.owner)}</b> Lead</span>
        </div>
        <a class="btn-solid" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">Open the Roblox group</a>
      </div>
    </div>
    <div class="branch-games-wrap">
      <div class="branch-subhead"><span>Public games</span><span data-branch-subhead-count>${b.games.length} listed on Roblox</span></div>
      ${b.games.length
        ? `<div class="bgame-grid">\n${b.games.map(renderGameCard).join('\n')}\n</div>`
        : `<p class="branch-empty">No public games in ${esc(b.name)} yet. They'll show up here once they're public on Roblox.</p>`}
    </div>
  </section>`).join('\n')}
</div>`;
}

function renderHeroBranchesHtml(branches) {
  const totalMembers = branches.reduce((s, b) => s + (b.members || 0), 0);
  const seen = new Set();
  const allGames = [...branches.flatMap(b => b.games), ...extraGames].filter(g => !seen.has(g.universeId) && seen.add(g.universeId));
  return `<div class="hero-panel">
  <div class="hero-panel-head"><span>Studio Branches</span><span data-hero-groups-summary>${branches.length} ${branches.length === 1 ? 'group' : 'groups'} · ${totalMembers.toLocaleString()} members</span></div>
  <div class="hero-branch-list">
${branches.map(b => `    <a class="hero-branch-row" href="branches/#branch-${esc(b.id)}" data-branch-id="${esc(b.id)}">
      ${b.iconUrl ? `<img src="${esc(b.iconUrl)}" alt="${esc(b.name)}">` : `<span class="hb-init">${esc(b.name.charAt(0))}</span>`}
      <div><b>${esc(b.name)}</b><small data-branch-summary>${b.members != null ? `${b.members.toLocaleString()} members` : 'Roblox group'} · ${b.games.length} public ${b.games.length === 1 ? 'game' : 'games'}</small></div>
    </a>`).join('\n')}
  </div>
  <div class="hero-panel-foot">
    <span data-hero-games-summary>${allGames.length} public ${allGames.length === 1 ? 'game' : 'games'} live across branches</span>
    <a href="branches/">All branches</a>
  </div>
</div>`;
}

// Totals strip shown at the top of the home, games and branches pages.
function renderStudioStatsHtml(branches) {
  const seen = new Set();
  const games = [...branches.flatMap(b => b.games), ...extraGames].filter(g => !seen.has(g.universeId) && seen.add(g.universeId));
  const visits = games.reduce((t, g) => t + (g.visits || 0), 0);
  const playing = games.reduce((t, g) => t + (g.playing || 0), 0);
  const members = branches.reduce((t, b) => t + (b.members || 0), 0);
  const livePayload = JSON.stringify({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    branches: branches.map(b => ({
      id: b.id,
      name: b.name,
      owner: b.owner,
      description: b.description,
      url: b.url,
      iconUrl: b.iconUrl,
      members: b.members,
      gamesCount: b.games.length,
      gameIds: b.games.map(g => g.universeId),
    })),
    games: games.map(g => ({
      universeId: g.universeId,
      playing: g.playing,
      visits: g.visits,
      base: !g.fromSiteGames,
      branchId: g.branchId || null,
    })),
  }).replace(/</g, '\\u003c');
  const stat = (key, value, label, extra = '') => `<div class="sstat${extra}"><b data-sstat="${key}">${value}</b><span data-sstat-label="${key}">${label}</span></div>`;
  return `<div class="studio-stats" role="group" aria-label="RUSHED totals across all groups">
  ${stat('playing', `<i class="live-dot" aria-hidden="true"></i>${playing.toLocaleString('en-US')}`, 'Playing now', ' sstat-live')}
  ${stat('visits', fmt(visits), 'Total visits')}
  ${stat('members', members.toLocaleString('en-US'), 'Group members')}
  ${stat('games', games.length, `Public ${games.length === 1 ? 'game' : 'games'}`)}
  ${stat('groups', branches.length, `Roblox ${branches.length === 1 ? 'group' : 'groups'}`)}
</div>
<script type="application/json" id="rushed-live-data">${livePayload}</script>`;
}

function renderAllGamesHtml(branches) {
  const seen = new Set();
  const all = [...branches.flatMap(b => b.games), ...extraGames].filter(g => !seen.has(g.universeId) && seen.add(g.universeId)).sort((a, b) => b.playing - a.playing || b.visits - a.visits);
  if (!all.length) {
    return `<div class="bgame-grid" data-all-games="1"></div>`;
  }
  return `<div class="bgame-grid" data-all-games="1">\n${all.map(renderGameCard).join('\n')}\n</div>`;
}

const { active: activeDbGames, hiddenIds } = await loadSupabaseSiteGames();
const [foundersData, branchesData, extraGames] = await Promise.all([
  loadFoundersData(),
  loadBranchesData(hiddenIds),
  loadExtraGames(activeDbGames, hiddenIds),
]);

console.log(
  `[build] Loaded ${branchesData.length} groups (${branchesData.filter(b => b.iconUrl).length} with icons), ` +
  `${branchesData.reduce((s, b) => s + b.games.length, 0)} group games, ${extraGames.length} extra games, ${hiddenIds.size} hidden.`
);

// Trusted partners, managed in the dashboard. The section is left out while there are none.
async function loadPartners() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return [];
  try {
    const rows = await fetchJson(
      `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/site_partners?select=name,logo,url&order=created_at.asc`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
    );
    return Array.isArray(rows) ? rows.filter(r => r.name && /^data:image\/png;base64,/.test(r.logo || '')) : [];
  } catch (err) {
    console.warn('[build] Could not load site_partners:', err.message);
    return [];
  }
}

// A moving strip of logos. Two identical halves slide left, so the loop has no visible seam.
function renderPartnersHtml(partners) {
  if (!partners.length) return '';
  const perHalf = Math.ceil(10 / partners.length) * partners.length; // enough tiles to fill wide screens
  const tile = (p, copy) => {
    const img = `<img src="${esc(p.logo)}" alt="${copy ? '' : esc(p.name)}">`;
    const attrs = `class="partner" title="${esc(p.name)}"`;
    const inner = /^https:\/\//.test(p.url || '')
      ? `<a ${attrs} href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"${copy ? ' tabindex="-1"' : ''}>${img}</a>`
      : `<div ${attrs}>${img}</div>`;
    return `<li${copy ? ' class="partner-copy" aria-hidden="true"' : ''}>${inner}</li>`;
  };
  const tiles = Array.from({ length: perHalf * 2 }, (_, n) => tile(partners[n % partners.length], n >= partners.length));
  return `<section class="partners-strip" aria-labelledby="partners-title">
  <h2 id="partners-title" class="partners-title"><span>Trusted partners</span></h2>
  <div class="partners-window">
    <ul class="partners" style="animation-duration:${perHalf * 4}s">
      ${tiles.join('\n      ')}
    </ul>
  </div>
</section>`;
}

const partnersData = await loadPartners();

const partial = name => readFileSync(join(partialsDir, `${name}.html`), 'utf8');
const parts = {
  head: partial('head'),
  header: partial('header'),
  footer: partial('footer'),
  backdrop: (partial('header').match(/<svg class="mb-shards"[\s\S]*?<\/svg>/) || [''])[0], // same background art as the main site
  team: renderTeamHtml(foundersData),
  branches: renderBranchesHtml(branchesData),
  hero_branches: renderHeroBranchesHtml(branchesData),
  branch_games: renderAllGamesHtml(branchesData),
  studio_stats: renderStudioStatsHtml(branchesData),
  partners: renderPartnersHtml(partnersData),
};

const attrs = text => Object.fromEntries([...text.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
const fill = (text, vars) => text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));

// The site's public address. Link previews (Discord etc.) always show this clean address for each page.
const SITE_URL = 'https://rushedstudio.xyz/';

// Totals for the link preview picture and the loading screen.
const shareGames = [...new Map([...branchesData.flatMap(b => b.games), ...extraGames].map(g => [g.universeId, g])).values()];
const shareStats = await getShareStats({
  siteUrl: SITE_URL,
  playing: shareGames.reduce((t, g) => t + (g.playing || 0), 0),
  visits: shareGames.reduce((t, g) => t + (g.visits || 0), 0),
  complete: robloxFailures === 0,
});
const sharePeak = fmt(shareStats.peak), shareVisits = fmt(shareStats.visits);
console.log(`[build] Link preview: ${sharePeak} peak CCU, ${shareVisits} visits.`);

function renderPage(html, depth, rel = 'index.html') {
  const rootPath = depth === 0 ? '' : '../'.repeat(depth);
  const pagePath = rel.split(sep).slice(0, -1).join('/');
  const base = { root: rootPath, v: VERSION, url: SITE_URL + (pagePath ? pagePath + '/' : ''),
    peak: sharePeak, visits: shareVisits, shareimg: `${SITE_URL}banner-share.jpg?v=${sharePeak}-${shareVisits}` };
  let out = html.replace(/<!--\s*@(header|head|footer|backdrop|team|branches|hero_branches|branch_games|studio_stats|partners)\b([^>]*?)-->/g, (m, name, rest) => {
    const a = attrs(rest);
    let piece = fill(parts[name], { ...base, ...a });
    if (name === 'header' && a.page) {
      piece = piece.replace(`data-page="${a.page}"`, `data-page="${a.page}" aria-current="page"`);
    }
    return piece;
  });
  out = fill(out, base);
  const left = out.match(/<!--\s*@\w+[^>]*|\{\{\w+\}\}/);
  if (left) throw new Error(`Unfilled marker left in page: ${left[0]}`);
  return out;
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const from = join(dir, name);
    if (from === partialsDir) continue;
    const rel = relative(src, from);
    const to = join(dist, rel);
    if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); walk(from); continue; }
    if (name.endsWith('.html')) {
      const depth = rel.split(sep).length - 1;
      writeFileSync(to, renderPage(readFileSync(from, 'utf8'), depth, rel));
    } else {
      copyFileSync(from, to);
    }
  }
}

if (existsSync(dist)) rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
walk(src);

// Link preview picture. If drawing fails, the plain copy from src/ is used so the site still publishes.
writeFileSync(join(dist, 'share-stats.json'), JSON.stringify(shareStats));
try {
  writeFileSync(join(dist, 'banner-share.jpg'), await drawShareImage(root, `${sharePeak} PEAK CCU`, `${shareVisits} VISITS`));
} catch (err) {
  console.warn('[build] Could not draw the link preview picture:', err.message);
}

// The dashboard talks to Supabase with the official client, copied in from node_modules.
const supabaseClient = join(root, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
if (!existsSync(supabaseClient)) { console.error('Build failed: run npm ci first (Supabase client missing)'); process.exit(1); }
mkdirSync(join(dist, 'dashboard', 'vendor'), { recursive: true });
copyFileSync(supabaseClient, join(dist, 'dashboard', 'vendor', 'supabase.js'));

// One page per game, so each game has its own text and address for search engines and AI tools.
const uniqueGames = [...new Map([...branchesData.flatMap(x => x.games), ...extraGames].map(g => [g.universeId, g])).values()]
  .filter(g => /^\d+$/.test(g.placeId));
for (const g of uniqueGames) {
  const pageUrl = `${SITE_URL}games/${g.placeId}/`;
  const about = String(g.description || '').trim();
  const summary = oneLine(about || `${g.name} is a Roblox game listed by RUSHED Studio.`).slice(0, 155);
  const others = uniqueGames.filter(o => o.universeId !== g.universeId).slice(0, 8);
  const html = `<!doctype html>
<html lang="en">
<head>
  <!-- @head title="${esc(oneLine(g.name))} | Roblox game | RUSHED Studio" desc="${esc(summary)}" -->
  ${jsonLd({ '@context': 'https://schema.org', '@type': 'VideoGame', name: g.name, url: pageUrl, description: summary,
    ...(g.thumbUrl ? { image: g.thumbUrl } : {}), gamePlatform: 'Roblox', sameAs: `https://www.roblox.com/games/${g.placeId}` })}
</head>
<body>
  <!-- @header page="games" -->
  <main id="main">
    <section class="rpage-head wrap" aria-labelledby="page-title">
      <p class="rcrumbs"><a href="../../">Home</a> / <a href="../">Games</a> / ${esc(g.name)}</p>
      <h1 id="page-title">${esc(g.name)}</h1>
      <p class="rpage-lead">A Roblox game listed by <a class="text-link" href="../../about/">RUSHED Studio</a>${g.branchId ? `, from our group <a class="text-link" href="../../branches/#branch-${esc(g.branchId)}">${esc(g.branchName)}</a>` : ''}.</p>
      <p><a class="btn-solid" href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">Play on Roblox</a></p>
    </section>
    <section class="rsec wrap">
      ${g.thumbUrl ? `<img src="${esc(g.thumbUrl)}" alt="${esc(g.name)} Roblox game thumbnail" width="768" height="432" style="max-width:100%;height:auto">` : ''}
      ${about ? `<h2>About ${esc(g.name)}</h2>\n      <p style="white-space:pre-line">${esc(about)}</p>` : ''}
    </section>
    ${others.length ? `<section class="rsec wrap">
      <h2>More games</h2>
      <ul>
${others.map(o => `        <li><a class="text-link" href="../${esc(o.placeId)}/">${esc(o.name)}</a></li>`).join('\n')}
      </ul>
    </section>` : ''}
  </main>
<!-- @footer -->
</body>
</html>`;
  mkdirSync(join(dist, 'games', g.placeId), { recursive: true });
  writeFileSync(join(dist, 'games', g.placeId, 'index.html'), renderPage(html, 2, join('games', g.placeId, 'index.html')));
}

// Plain-text summary of the site for AI tools (llms.txt).
writeFileSync(join(dist, 'llms.txt'), `# RUSHED Studio

> Roblox game studio that makes Roblox games and buys them from other developers. Run by SHARKDEV_ALT2 and FatalQuackers.

Also called RUSHED, RUSHED Studios, RUSHED Games and RushedRoblox. Official website: ${SITE_URL}

## Pages
- [About](${SITE_URL}about/): who we are and how we work
- [Games](${SITE_URL}games/): public games with player counts and links
- [Groups](${SITE_URL}branches/): our Roblox groups
- [Team](${SITE_URL}team/): founders and how to join the scouts
- [Sell your Roblox game](${SITE_URL}sell-your-roblox-game/): what we look for and what to send
- [Contact](${SITE_URL}contact/)

## Games
${uniqueGames.map(g => `- [${oneLine(g.name).replace(/[\[\]]/g, '')}](${SITE_URL}games/${g.placeId}/)`).join('\n')}
`);

const pages = [];
(function list(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) list(p); else if (n.endsWith('.html')) pages.push(relative(dist, p));
  }
})(dist);
// Search engines: list every public page (the dashboard is marked noindex, so it's left out).
const publicPages = pages.map(p => p.split(sep).join('/')).filter(p => p.endsWith('index.html') && !p.startsWith('dashboard/')).sort();
writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${publicPages.map(p => `  <url><loc>${SITE_URL}${p.replace(/index\.html$/, '')}</loc></url>`).join('\n')}
</urlset>
`);
writeFileSync(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`);
if (!pages.includes('index.html')) { console.error('Build failed: index.html missing'); process.exit(1); }
console.log(`Built ${pages.length} pages: ${pages.join(', ')}`);
