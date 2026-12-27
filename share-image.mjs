// Draws the link preview picture (Discord, X, etc.) from the real totals of the games on the site.
import { join } from 'node:path';

async function loadPrevious(siteUrl) {
  try {
    const res = await fetch(`${siteUrl}share-stats.json?t=${Date.now()}`, { signal: AbortSignal.timeout(10_000) });
    if (res.ok) return await res.json();
  } catch { /* use what Roblox says now */ }
  return {};
}

// Visits come straight from Roblox. If Roblox didn't answer in full (complete = false),
// the last saved total for the same number of games is kept instead of showing a wrong low number.
export async function getShareStats({ siteUrl, games, visits, complete }) {
  if (complete) return { games, visits };
  const prev = await loadPrevious(siteUrl);
  const saved = Number(prev.games) === games ? Number(prev.visits) || 0 : 0;
  return { games, visits: Math.max(saved, visits) };
}

export async function drawShareImage(root, left, right, thumbs = []) {
  const { createCanvas, GlobalFonts, loadImage } = await import('@napi-rs/canvas');
  if (!GlobalFonts.registerFromPath(join(root, 'assets', 'nunito-sans-latin-700-normal.woff2'), 'Share')) throw new Error('font not loaded');
  const W = 1200, H = 675;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#080D18'); bg.addColorStop(0.55, '#10264B'); bg.addColorStop(1, '#174FA5');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Our own games side by side behind the logo, darkened so the text stays readable.
  const pics = [];
  for (const url of thumbs.filter(Boolean).slice(0, 4)) {
    try { pics.push(await loadImage(url)); } catch { /* skip a picture that won't load */ }
  }
  const slant = 60, w = W / (pics.length || 1);
  pics.forEach((img, i) => {
    const x0 = i * w, x1 = x0 + w, first = i === 0, last = i === pics.length - 1;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(first ? 0 : x0 + slant + 5, 0); ctx.lineTo(last ? W : x1 + slant - 5, 0);
    ctx.lineTo(last ? W : x1 - slant - 5, H); ctx.lineTo(first ? 0 : x0 - slant + 5, H);
    ctx.closePath(); ctx.clip();
    const cw = w + slant * 2, s = Math.max(cw / img.width, H / img.height);
    ctx.drawImage(img, x0 + w / 2 - (img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
    ctx.restore();
  });
  if (pics.length) { ctx.fillStyle = 'rgba(8,13,24,.62)'; ctx.fillRect(0, 0, W, H); }

  ctx.shadowColor = 'rgba(0,0,0,.75)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#FFFFFF';
  ctx.save();
  ctx.transform(1, 0, -0.16, 1, 0, 0); // slanted, like the RUSHED logo
  ctx.font = '150px Share';
  ctx.fillText('RUSHED', 600 + 0.16 * 372 - ctx.measureText('RUSHED').width / 2, 372);
  ctx.restore();
  ctx.shadowBlur = 8;
  ctx.font = '36px Share';
  const gap = 40, lw = ctx.measureText(left).width, rw = ctx.measureText(right).width;
  const x = 600 - (lw + gap * 2 + 2 + rw) / 2, y = 441;
  ctx.fillText(left, x, y);
  ctx.fillText(right, x + lw + gap * 2 + 2, y);
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.fillRect(x + lw + gap, 412, 2, 34);
  return canvas.toBuffer('image/jpeg', 90);
}
