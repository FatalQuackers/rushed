// Draws the link preview picture (Discord, X, etc.) with up-to-date totals.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Last known totals (24 Dec 2026), used only if the live site's saved record can't be read.
const FALLBACK = { peak: 103_000, visits: 174_000_000 };

// Highest combined CCU so far, given by the owner (24 Dec 2026). The site only shows a higher number once it's beaten.
const RECORD_PEAK = 103_000;

async function loadPrevious(siteUrl) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(`${siteUrl}share-stats.json?t=${Date.now()}`, { signal: AbortSignal.timeout(10_000) });
      if (res.status === 404) break; // first ever build
      if (res.ok) {
        const s = await res.json();
        if (Number(s.peak) > 0 && Number(s.visits) > 0) return { peak: Number(s.peak), visits: Number(s.visits) };
      }
    } catch { /* try again */ }
    await new Promise(r => setTimeout(r, 1000 * (i + 1)));
  }
  console.warn('[build] No saved share stats found, starting from the last known totals.');
  return FALLBACK;
}

// Peak is the most players ever seen at once across all games, so it only goes up.
// Visits follow Roblox, but never drop just because Roblox didn't answer in full (complete = false).
export async function getShareStats({ siteUrl, playing, visits, complete }) {
  const prev = await loadPrevious(siteUrl);
  return {
    peak: Math.max(RECORD_PEAK, prev.peak, playing),
    visits: complete && visits > 0 ? visits : Math.max(prev.visits, visits),
  };
}

export async function drawShareImage(root, left, right) {
  const { createCanvas, GlobalFonts, loadImage } = await import('@napi-rs/canvas');
  if (!GlobalFonts.registerFromPath(join(root, 'assets', 'nunito-sans-latin-700-normal.woff2'), 'Share')) throw new Error('font not loaded');
  const base = await loadImage(readFileSync(join(root, 'assets', 'share-base.png')));
  const canvas = createCanvas(1200, 675);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(base, 0, 0, 1200, 675);
  ctx.font = '36px Share';
  const gap = 40, lw = ctx.measureText(left).width, rw = ctx.measureText(right).width;
  const x = 600 - (lw + gap * 2 + 2 + rw) / 2, y = 431;
  ctx.shadowColor = 'rgba(0,0,0,.75)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#F7F7F7';
  ctx.fillText(left, x, y);
  ctx.fillText(right, x + lw + gap * 2 + 2, y);
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.fillRect(x + lw + gap, 402, 2, 34);
  return canvas.toBuffer('image/jpeg', 90);
}
