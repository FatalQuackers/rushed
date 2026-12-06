// RUSHED site behaviour: theme toggle, mobile menu, contact form, scroll progress.
(() => {
  const root = document.documentElement;
  const qs = (sel, el = document) => el.querySelector(sel);
  const qsa = (sel, el = document) => Array.from(el.querySelectorAll(sel));

  root.classList.add('js');

  const yearEl = qs('#year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const themeBtn = qs('.theme-btn');
  const paintThemeBtn = () => {
    const dark = root.getAttribute('data-theme') === 'dark';
    themeBtn.setAttribute('aria-pressed', String(dark));
    themeBtn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  };
  if (themeBtn) {
    paintThemeBtn();
    themeBtn.addEventListener('click', () => {
      const dark = root.getAttribute('data-theme') !== 'dark';
      if (dark) root.setAttribute('data-theme', 'dark'); else root.removeAttribute('data-theme');
      try { localStorage.setItem('rushed-theme', dark ? 'dark' : 'light'); } catch (e) {}
      paintThemeBtn();
    });
  }

  const form = qs('#talk-form');
  if (form) {
    const note = qs('.form-note', form);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const missing = qsa('[required]', form).filter(f => !f.value.trim());
      qsa('[required]', form).forEach(f => f.classList.toggle('is-invalid', !f.value.trim()));
      if (missing.length) {
        note.textContent = 'Add your name and a message first.';
        note.classList.add('is-error');
        missing[0].focus();
        return;
      }
      const data = new FormData(form);
      const body = [
        `Name: ${data.get('name')}`,
        data.get('roblox') ? `Roblox: ${data.get('roblox')}` : '',
        `Topic: ${data.get('topic')}`,
        '',
        data.get('message')
      ].filter((line, i) => line !== '' || i === 3).join('\n');
      const subject = `${data.get('topic')} — RUSHED`;
      note.classList.remove('is-error');
      note.textContent = 'Opening your email app… press send there to reach us.';
      window.location.href = `mailto:hello@rushed.studio?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    });
  }

  const track = qs('.progress');
  const bar = qs('.progress span');
  if (track && bar) {
    let hideTimer = 0;
    const paintProgress = () => {
      const room = root.scrollHeight - window.innerHeight;
      bar.style.width = (room > 0 ? (window.scrollY / room) * 100 : 0) + '%';
    };
    window.addEventListener('scroll', () => {
      paintProgress();
      track.classList.add('show');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => track.classList.remove('show'), 900);
    }, { passive: true });
    window.addEventListener('resize', paintProgress, { passive: true });
    paintProgress();
  }

  const toggle = qs('.menu-btn');
  const nav = qs('#site-nav');
  if (toggle && nav) {
    const compact = window.matchMedia('(max-width: 820px)');
    const syncInert = () => {
      const hidden = compact.matches && !nav.classList.contains('open');
      nav.toggleAttribute('inert', hidden);
      if (hidden) nav.setAttribute('aria-hidden', 'true'); else nav.removeAttribute('aria-hidden');
    };
    const setMenu = open => {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      nav.classList.toggle('open', open);
      syncInert();
    };
    compact.addEventListener('change', () => setMenu(false));
    syncInert();
    toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
    qsa('a', nav).forEach(a => a.addEventListener('click', () => setMenu(false)));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
    document.addEventListener('click', e => {
      if (nav.classList.contains('open') && !nav.contains(e.target) && !toggle.contains(e.target)) setMenu(false);
    });
  }
})();

// "updated 5 min ago" on the studio totals strip
document.querySelectorAll('time[data-updated]').forEach(t => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(t.getAttribute('datetime'))) / 60000));
  t.textContent = mins < 1 ? 'updated just now' : mins < 60 ? `updated ${mins} min ago` : mins < 1440 ? `updated ${Math.round(mins / 60)} h ago` : `updated ${new Date(t.getAttribute('datetime')).toLocaleDateString()}`;
});
