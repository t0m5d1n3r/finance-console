// Setzt Farbthema, Hell/Dunkel und Stil vor dem ersten Zeichnen (kein Aufblitzen). Gespeichert pro Browser.
(() => {
  // [id, Name, Gruppe, passender Stil]
  const THEMES = [
    ['glut', 'Glut', 'modern', 'weich'], ['cyberpunk', 'Cyberpunk', 'modern', 'cyberpunk'], ['glas', 'Glas', 'modern', 'glas'],
    ['neumorph', 'Neumorph', 'modern', 'neumorph'], ['terminal', 'Terminal', 'modern', 'terminal'], ['corporate', 'Corporate', 'modern', 'corporate'],
    ['minimal', 'Minimal', 'modern', 'minimal'], ['anthrazit', 'Anthrazit', 'modern', 'classic'], ['kontrast', 'Hoher Kontrast', 'modern', 'kontrast'],
    ['standard', 'Grün', 'classic', 'standard'], ['nord', 'Nord', 'classic', 'standard'], ['dracula', 'Dracula', 'classic', 'standard'],
    ['solarized', 'Solarized', 'classic', 'standard'], ['gruvbox', 'Gruvbox', 'classic', 'standard'], ['catppuccin', 'Catppuccin', 'classic', 'standard'],
    ['tokyonight', 'Tokyo Night', 'classic', 'standard'], ['one', 'One', 'classic', 'standard'], ['github', 'GitHub', 'classic', 'standard'], ['rosepine', 'Rosé Pine', 'classic', 'standard'],
  ];
  const STYLES = [
    ['standard', 'Standard', 'rund, ruhig'], ['weich', 'Weich', 'weiche Schatten'], ['glas', 'Glas', 'durchscheinend'], ['neumorph', 'Neumorph', 'weich geprägt'],
    ['cyberpunk', 'Cyberpunk', 'Neon, eckig'], ['terminal', 'Terminal', 'Monospace'], ['corporate', 'Corporate', 'sachlich'], ['minimal', 'Minimal', 'flach'],
    ['classic', 'Klassisch', 'kompakt'], ['kontrast', 'Hoher Kontrast', 'barrierearm'],
  ];
  const root = document.documentElement;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const read = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
  // fruehere Kennungen auf die neuen Namen umstellen
  const RENAMED = { proxcenter: 'glut', proxmox: 'anthrazit' }, RENAMED_STYLE = { proxcenter: 'weich' };
  let theme = read('cdTheme', 'corporate'); let mode = read('cdMode', 'auto'); let style = read('cdStyle', 'standard');
  theme = RENAMED[theme] || theme; style = RENAMED_STYLE[style] || style;
  if (!THEMES.some(([id]) => id === theme)) theme = 'corporate';
  if (!['auto', 'light', 'dark'].includes(mode)) mode = 'auto';
  if (style !== 'auto' && !STYLES.some(([id]) => id === style)) style = 'auto';
  const resolved = () => (mode === 'auto' ? (mq.matches ? 'dark' : 'light') : mode);
  const styleFor = (t) => (THEMES.find(([id]) => id === t) || [])[3] || 'standard';
  const resolvedStyle = () => (style === 'auto' ? styleFor(theme) : style);
  const apply = () => {
    root.dataset.theme = theme; root.dataset.mode = resolved(); root.dataset.style = resolvedStyle();
    const meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.content = getComputedStyle(root).getPropertyValue('--surface').trim() || '#fff';
  };
  mq.addEventListener('change', () => { if (mode === 'auto') apply(); });
  window.cdTheme = {
    THEMES, STYLES, styleFor,
    get: () => ({ theme, mode, style, resolved: resolved(), resolvedStyle: resolvedStyle() }),
    set(t, m, s) {
      if (t && THEMES.some(([id]) => id === t)) theme = t;
      if (m && ['auto', 'light', 'dark'].includes(m)) mode = m;
      if (s && (s === 'auto' || STYLES.some(([id]) => id === s))) style = s;
      try { localStorage.setItem('cdTheme', theme); localStorage.setItem('cdMode', mode); localStorage.setItem('cdStyle', style); } catch {}
      apply();
    },
  };
  apply();
})();
