{
  // The territory maps in /data were produced by Terra Altera's own detection and
  // extraction code. Each pixel's gray level, divided by 20, is a territory id.
  const root = document.querySelector('[data-demo=altera]');
  const $ = part => root.querySelector(`[data-part=${part}]`);
  const canvas = $('map'), ctx = canvas.getContext('2d');
  const LW = 1080, LH = 540, RAD = Math.PI / 180;
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const labels = new Map();
  const loadLabels = async id => {
    if (labels.has(id)) return labels.get(id);
    const image = new Image(); image.src = `/data/${id}.png`; await image.decode();
    const c = document.createElement('canvas'); c.width = LW; c.height = LH;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(image, 0, 0);
    const data = g.getImageData(0, 0, LW, LH).data, out = new Uint8Array(LW * LH);
    for (let i = 0; i < out.length; i++) out[i] = Math.round(data[i * 4] / 20);
    labels.set(id, out);
    return out;
  };
  const start = async () => {
    const response = await fetch('/data/worlds.json');
    if (!response.ok) throw new Error('worlds');
    const worlds = await response.json();
    for (const w of worlds) $('world').add(new Option(w.title, w.id));
    let world, map, colors, picked = null, view = root.querySelector('[data-view][aria-pressed=true]').dataset.view, turnLng = 10, turnLat = 25, size = 1, W = 0, H = 0, queued = false, wanted = 0;

    const radius = () => (Math.min(W, H) / 2 - 12) * size;
    // Where a point on the canvas falls on Earth, in degrees, or null for off the map.
    const place = (x, y) => {
      if (view === 'flat') {
        const w = Math.min(W, H * 2), h = w / 2, u = (x - (W - w) / 2) / w, v = (y - (H - h) / 2) / h;
        return u < 0 || u >= 1 || v < 0 || v >= 1 ? null : [u * 360 - 180, 90 - v * 180];
      }
      const R = radius(), a = (x - W / 2) / R, b = (H / 2 - y) / R, r2 = a * a + b * b;
      if (r2 >= 1) return null;
      const c = Math.sqrt(1 - r2), s = Math.sin(turnLat * RAD), k = Math.cos(turnLat * RAD);
      const lng = turnLng + Math.atan2(a, c * k - b * s) / RAD;
      return [((lng + 540) % 360 + 360) % 360 - 180, Math.asin(Math.max(-1, Math.min(1, b * k + c * s))) / RAD];
    };
    const idAt = (c, r) => map[Math.max(0, Math.min(LH - 1, r)) * LW + (c % LW + LW) % LW];

    const draw = () => {
      queued = false;
      if (!map || !W || view === 'picture') return;
      const dark = rgb(getComputedStyle(document.documentElement).getPropertyValue('--mo-surface').trim())[0] < 128;
      const palette = [dark ? [36, 58, 98] : [201, 219, 246]];
      for (const p of world.polities) {
        const c = rgb(colors[p.id]);
        palette[p.id] = picked && picked !== p.id ? c.map((v, i) => v * .35 + palette[0][i] * .65) : c;
      }
      const n = canvas.width, m = canvas.height, dpr = n / W, frame = ctx.createImageData(n, m), px = frame.data;
      const R = radius(), globe = view === 'globe', s = Math.sin(turnLat * RAD), k = Math.cos(turnLat * RAD);
      const flatW = Math.min(W, H * 2), left = (W - flatW) / 2, top = (H - flatW / 2) / 2;
      // Same math as place(), written out because it runs for every pixel.
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
        const x = (i + .5) / dpr, y = (j + .5) / dpr;
        let u, v, shade = 1, alpha = 255;
        if (globe) {
          const a = (x - W / 2) / R, b = (H / 2 - y) / R, r2 = a * a + b * b;
          if (r2 >= 1) continue;
          const c = Math.sqrt(1 - r2);
          u = (turnLng + Math.atan2(a, c * k - b * s) / RAD + 180) * 3;
          v = (90 - Math.asin(b * k + c * s) / RAD) * 3;
          shade = 1 - .22 * r2 * r2;
          if (r2 > .97) alpha = Math.min(255, (1 - Math.sqrt(r2)) * R * dpr * 255);
        } else {
          u = (x - left) / flatW * LW; v = (y - top) / flatW * 2 * LH;
          if (u < 0 || u >= LW || v < 0 || v >= LH) continue;
        }
        // Blend the four nearest samples so borders stay smooth when enlarged.
        u -= .5; v -= .5;
        const c = Math.floor(u), r = Math.floor(v), fu = u - c, fv = v - r;
        const c0 = ((c % LW) + LW) % LW, c1 = c0 + 1 === LW ? 0 : c0 + 1;
        const r0 = Math.max(0, r) * LW, r1 = Math.min(LH - 1, r + 1) * LW;
        const A = map[r0 + c0], B = map[r0 + c1], C = map[r1 + c0], D = map[r1 + c1], o = (j * n + i) * 4;
        const PA = palette[A];
        if (A === B && A === C && A === D) {
          px[o] = PA[0] * shade; px[o + 1] = PA[1] * shade; px[o + 2] = PA[2] * shade;
        } else {
          const PB = palette[B], PC = palette[C], PD = palette[D];
          const wa = (1 - fu) * (1 - fv) * shade, wb = fu * (1 - fv) * shade, wc = (1 - fu) * fv * shade, wd = fu * fv * shade;
          for (let q = 0; q < 3; q++) px[o + q] = PA[q] * wa + PB[q] * wb + PC[q] * wc + PD[q] * wd;
        }
        px[o + 3] = alpha;
      }
      ctx.putImageData(frame, 0, 0);
    };
    const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
    const read = () => {
      const p = world.polities.find(x => x.id === picked);
      $('reading').textContent = p ? p.name
        : view === 'picture' ? `The original picture. Terra Altera matched it to the ${world.projection} projection, centered on ${world.meridian}° east.`
          : 'Choose a territory to change its color.';
      $('color').disabled = !p;
      if (p) $('color').value = colors[p.id];
    };
    const pick = id => {
      picked = id || null;
      for (const b of $('territories')?.children ?? []) b.setAttribute('aria-pressed', Number(b.dataset.id) === picked);
      read(); redraw();
    };
    const paintChips = () => { for (const b of $('territories')?.children ?? []) b.firstChild.style.background = colors[b.dataset.id]; };
    const show = () => {
      canvas.hidden = view === 'picture'; $('picture').hidden = view !== 'picture';
      for (const b of root.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === view);
      canvas.style.touchAction = view === 'globe' ? 'pan-y' : 'auto';
      read(); resize();
    };
    const resize = () => {
      if (canvas.hidden) return;
      W = canvas.clientWidth; H = canvas.clientHeight;
      const dpr = Math.min(1.5, devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      redraw();
    };
    const open = async id => {
      const turn = ++wanted, next = worlds.find(w => w.id === id), data = await loadLabels(id);
      if (turn !== wanted) return;
      world = next; map = data; picked = null;
      colors = Object.fromEntries(world.polities.map(p => [p.id, p.color]));
      $('picture').src = `/img/${id}.webp`; $('picture').alt = `The original flat map: ${world.title}`;
      $('territories')?.replaceChildren(...world.polities.map(p => {
        const b = document.createElement('button'); b.type = 'button'; b.dataset.id = p.id; b.setAttribute('aria-pressed', 'false');
        b.append(document.createElement('i'), p.name);
        b.addEventListener('click', () => pick(picked === p.id ? null : p.id));
        return b;
      }));
      paintChips(); show();
    };
    const fail = () => { $('status').hidden = false; $('status').textContent = 'The demo did not load. Refresh the page to try again.'; };

    mapInput(canvas, {
      turn: (dx, dy) => {
        if (view !== 'globe') return;
        const k = 57.3 / radius();
        turnLng -= dx * k; turnLat = Math.max(-90, Math.min(90, turnLat + dy * k)); redraw();
      },
      zoom: k => { if (view === 'globe') { size = Math.max(1, Math.min(4, size * k)); redraw(); } },
      tap: ([x, y]) => { const at = place(x, y); pick(at && idAt(Math.floor((at[0] + 180) * 3), Math.floor((90 - at[1]) * 3))); },
    });
    $('world').addEventListener('change', event => open(event.target.value).catch(fail));
    $('color').addEventListener('input', event => { if (picked) { colors[picked] = event.target.value; paintChips(); redraw(); } });
    $('reset').addEventListener('click', () => { for (const p of world.polities) colors[p.id] = p.color; paintChips(); read(); redraw(); });
    for (const b of root.querySelectorAll('[data-view]')) b.addEventListener('click', () => { view = b.dataset.view; show(); });
    new ResizeObserver(resize).observe(canvas);
    new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
    await open(worlds[0].id);
    $('status').hidden = true; root.classList.remove('waiting');
  };
  whenNear(root, () => start().catch(() => { $('status').hidden = false; $('status').textContent = 'The demo did not load. Refresh the page to try again.'; }));
}
