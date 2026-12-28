{
  const root = document.querySelector('[data-demo=cognita]');
  const $ = part => root.querySelector(`[data-part=${part}]`);
  const canvas = $('map'), ctx = canvas.getContext('2d');
  // Viridis, the ramp Terra Cognita uses for its World Bank maps.
  const STOPS = ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725']
    .map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
  const ramp = t => {
    const x = Math.min(1, Math.max(0, t)) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(x));
    return `rgb(${STOPS[i].map((v, k) => Math.round(v + (STOPS[i + 1][k] - v) * (x - i))).join()})`;
  };
  // The color scale stays fixed across years, so a change in color is a change in value.
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 });
  const SCALE = {
    life: { lo: 35, hi: 85, show: v => `${v.toFixed(1)} years`, end: v => `${v} years` },
    gdppc: { lo: 100, hi: 1e5, log: true, show: v => `$${compact.format(v)} per person`, end: v => `$${compact.format(v)}` },
    gdp: { lo: 1e8, hi: 3e13, log: true, show: v => `$${compact.format(v)}`, end: v => `$${compact.format(v)}` },
    // Countries differ in size far more than any one of them grows, so coloring by
    // headcount hides the change. This colors by growth since the first year instead.
    pop: { title: 'Population growth', growth: true, lo: 1, hi: 8, log: true, show: v => `${compact.format(v)} people`, loText: 'Same as 1960 or less', hiText: '8 times 1960 or more' },
  };
  const titleOf = m => SCALE[m.key].title || m.title;
  const start = async () => {
    const load = async url => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.json(); };
    const [world, bank] = await Promise.all([load('/data/countries.json'), load('/data/world-bank.json')]);
    const land = world.features;
    let view = root.querySelector('[data-view][aria-pressed=true]').dataset.view, measure = bank.measures.find(m => m.key === root.dataset.measure) || bank.measures[0], year = measure.last, picked = null, hovered = null;
    let rotate = [-15, -20], size = 1, W = 0, H = 0, projection, queued = false, timer = 0;

    for (const m of bank.measures) $('measure').add(new Option(titleOf(m), m.key));
    if ($('country')) for (const f of [...land].sort((a, b) => a.properties.name.localeCompare(b.properties.name))) $('country').add(new Option(f.properties.name, f.id));
    $('measure').value = measure.key;
    const valueOf = id => measure.values[id]?.[year - bank.first] ?? null;
    // What the color stands for: the value itself, or how many times the first year's it is.
    const levelOf = id => {
      const v = valueOf(id);
      if (v === null || !SCALE[measure.key].growth) return v;
      const base = measure.values[id][0];
      return base ? v / base : null;
    };
    const colorOf = v => {
      const s = SCALE[measure.key], g = s.log ? Math.log : Number;
      return ramp((g(v) - g(s.lo)) / (g(s.hi) - g(s.lo)));
    };

    const project = () => {
      projection = (view === 'globe' ? d3.geoOrthographic() : d3.geoNaturalEarth1());
      const pad = 12;
      projection.rotate(view === 'globe' ? rotate : [rotate[0], 0]).fitExtent([[pad, pad], [W - pad, H - pad]], { type: 'Sphere' });
      projection.scale(projection.scale() * size).translate([W / 2, H / 2]).precision(.4);
    };
    const draw = () => {
      queued = false;
      const css = getComputedStyle(document.documentElement), get = name => css.getPropertyValue(name).trim();
      const line = get('--mo-surface'), none = get('--mo-border-strong'), ink = get('--mo-text');
      project();
      const path = d3.geoPath(projection, ctx), dpr = canvas.width / W;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = get('--mo-surface-subtle'); ctx.fill();
      ctx.lineJoin = 'round';
      for (const f of land) {
        const v = levelOf(f.id);
        ctx.beginPath(); path(f);
        ctx.fillStyle = v === null ? none : colorOf(v); ctx.fill();
        ctx.lineWidth = .7; ctx.strokeStyle = line; ctx.stroke();
      }
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.lineWidth = 1; ctx.strokeStyle = none; ctx.stroke();
      for (const id of new Set([hovered, picked])) {
        const f = id && land.find(x => x.id === id);
        if (f) { ctx.beginPath(); path(f); ctx.lineWidth = id === picked ? 2.5 : 1.5; ctx.strokeStyle = ink; ctx.stroke(); }
      }
    };
    const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
    const grown = id => {
      const times = SCALE[measure.key].growth && year > bank.first && levelOf(id);
      return times ? `, ${times.toFixed(1)} times ${bank.first}` : '';
    };
    const read = () => {
      const id = hovered || picked, f = id && land.find(x => x.id === id), v = id && valueOf(id);
      $('reading').textContent = !f ? `${titleOf(measure)}, ${year}. Choose a country to see its number.`
        : `${f.properties.name}, ${year}: ${v === null ? 'no data' : SCALE[measure.key].show(v) + grown(id)}`;
    };
    const sync = () => {
      const s = SCALE[measure.key];
      $('year').min = bank.first; $('year').max = measure.last; $('year').value = year;
      $('year-out').textContent = year;
      $('lo').textContent = s.loText || `${s.end(s.lo)} or less`; $('hi').textContent = s.hiText || `${s.end(s.hi)} or more`;
      read(); redraw();
    };
    const stop = () => { clearInterval(timer); timer = 0; $('play').textContent = 'Play'; };
    const resize = () => {
      W = canvas.clientWidth; H = canvas.clientHeight;
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      redraw();
    };
    const find = xy => {
      const p = projection?.invert(xy);
      if (!p || p.some(Number.isNaN)) return null;
      // Outside the globe's edge, invert still answers; check it lands back under the pointer.
      const back = projection(p);
      if (!back || Math.hypot(back[0] - xy[0], back[1] - xy[1]) > 1) return null;
      return land.find(f => d3.geoContains(f, p))?.id ?? null;
    };
    const pick = id => { picked = id; hovered = null; if ($('country')) $('country').value = id || ''; read(); redraw(); };

    mapInput(canvas, {
      turn: (dx, dy) => {
        const k = 57.3 / projection.scale();
        rotate = [rotate[0] + dx * k, Math.max(-90, Math.min(90, rotate[1] - (view === 'globe' ? dy * k : 0)))];
        redraw();
      },
      zoom: k => { size = Math.max(1, Math.min(6, size * k)); redraw(); },
      tap: xy => pick(find(xy)),
      hover: xy => { const id = xy && find(xy); if (id !== hovered) { hovered = id; read(); redraw(); } },
    });
    $('measure').addEventListener('change', event => {
      // Measures end in different years. Someone at the latest year stays at the latest,
      // so Play starts over instead of stopping one year later.
      const latest = year >= measure.last;
      measure = bank.measures.find(m => m.key === event.target.value);
      year = latest ? measure.last : Math.min(year, measure.last); sync();
    });
    $('country')?.addEventListener('change', event => {
      const f = land.find(x => x.id === event.target.value);
      if (f) { const [lng, lat] = d3.geoCentroid(f); rotate = [-lng, -lat]; }
      pick(f?.id ?? null);
    });
    $('year').addEventListener('input', event => { stop(); year = Number(event.target.value); sync(); });
    $('play').addEventListener('click', () => {
      if (timer) { stop(); return; }
      if (year >= measure.last) year = bank.first;
      $('play').textContent = 'Pause';
      sync();
      timer = setInterval(() => { if (year >= measure.last) stop(); else { year++; sync(); } }, 140);
    });
    for (const b of root.querySelectorAll('[data-view]')) b.addEventListener('click', () => {
      view = b.dataset.view; size = 1;
      for (const o of root.querySelectorAll('[data-view]')) o.setAttribute('aria-pressed', o === b);
      redraw();
    });
    new ResizeObserver(resize).observe(canvas);
    new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
    $('status').hidden = true; root.classList.remove('waiting');
    sync();
  };
  whenNear(root, () => start().catch(() => { $('status').hidden = false; $('status').textContent = 'The demo did not load. Refresh the page to try again.'; }));
}
