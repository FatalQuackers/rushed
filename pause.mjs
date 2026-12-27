// Pauses the website and dashboard. While PAUSED is true, every page shows a short notice.
// Nothing is deleted: all pages are still in src/. To bring the site back, set PAUSED to false.
import { rmSync, mkdirSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';

export const PAUSED = true;

const page = (title, text) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#080D18">
  <meta name="description" content="The RUSHED website and dashboard are paused.">
  <meta property="og:title" content="RUSHED is paused">
  <meta property="og:description" content="The RUSHED website and dashboard are paused.">
  <title>RUSHED is paused</title>
  <link rel="icon" href="/mark.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=DM+Sans:wght@400;600&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; }
    body { min-height: 100vh; min-height: 100svh; display: flex; flex-direction: column; justify-content: center; padding: 48px 7vw; background: #080D18; color: #f4f0e7; font: 400 18px/1.6 'DM Sans', Arial, sans-serif; }
    main { width: 100%; max-width: 640px; margin: 0 auto; }
    .name { font: 400 20px/1 'Archivo Black', Impact, sans-serif; margin-bottom: 40px; }
    .name b { color: #f34b3f; font-weight: 400; }
    h1 { font: 400 clamp(34px, 7vw, 58px)/1.08 'Archivo Black', Impact, sans-serif; text-wrap: balance; margin-bottom: 24px; }
    p { color: #c3c6d0; max-width: 54ch; }
    p + p { margin-top: 14px; }
    strong { color: #f4f0e7; font-weight: 600; }
  </style>
</head>
<body>
  <main>
    <div class="name">RUSHED<b>.</b></div>
    <h1>${title}</h1>
    <p>${text}</p>
    <p>Questions? Message <strong>fatalquackers</strong> on Discord.</p>
  </main>
</body>
</html>
`;

const SITE = page('This website is paused.', 'The RUSHED website and dashboard are both paused for now. We aren’t taking applications or game submissions.');
const DASHBOARD = page('The dashboard is paused.', 'You can’t sign in or sign up right now. Existing accounts and records have not been deleted.');

export function buildPausedSite(src, dist) {
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });
  const walk = dir => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (e.name !== '_partials') walk(join(dir, e.name)); continue; }
      if (!e.name.endsWith('.html')) continue;
      const rel = relative(src, join(dir, e.name));
      const out = join(dist, rel);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, /^(dashboard|bot)[\\/]/.test(rel) ? DASHBOARD : SITE);
    }
  };
  walk(src);
  writeFileSync(join(dist, '404.html'), SITE); // covers old links, such as single game pages
  copyFileSync(join(src, 'mark.svg'), join(dist, 'mark.svg'));
  console.log('Site is PAUSED: built the notice pages only. Set PAUSED to false in pause.mjs to bring it back.');
}
