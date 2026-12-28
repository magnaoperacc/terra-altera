{
  // Follows the system until the visitor picks a theme, then remembers the pick.
  const root = document.documentElement;
  const button = document.getElementById('theme');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : system.matches;
  const sync = () => {
    const dark = isDark();
    button.classList.toggle('dark', dark);
    button.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    button.title = button.getAttribute('aria-label');
    if (root.dataset.theme) for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = dark ? '#111417' : '#f4f2ea';
  };
  button.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem('mo-theme', root.dataset.theme); } catch {}
  });
  const watch = new MutationObserver(sync);
  watch.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  system.addEventListener('change', sync);
  button.hidden = false;
  sync();
}
