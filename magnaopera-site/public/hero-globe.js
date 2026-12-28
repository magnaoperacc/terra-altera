{
  // The homepage globe. It turns by itself, turns faster under the pointer, and the
  // longer the pointer stays, the faster it gets. img/globe.svg is the same globe
  // at the starting angle, and stays in place without JavaScript or with reduced motion.
  const IDLE = 4, HOVER = 26;   // degrees per second, as on the Terra Cognita homepage
  const GAIN = 1.005;           // half a percent faster for every second of hovering
  const TOP = 360;              // one turn a second, so it never becomes a strobe
  const EASE = .4;              // seconds to settle into a new speed

  const still = document.querySelector('.sunrise .globe'), hero = still.closest('.hero');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  canvas.className = 'globe'; canvas.setAttribute('aria-hidden', 'true');
  const projection = d3.geoOrthographic().precision(.4), path = d3.geoPath(projection, ctx);
  const grid = d3.geoGraticule10(), sphere = { type: 'Sphere' };
  let land, lng = 95, speed = IDLE, held = 0, last = 0, frame = 0, shown = false, mouse = null, R = 0;

  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    R = w * .498;
    projection.scale(R).translate([w / 2, w / 2]).clipExtent([[0, 0], [w, h]]);
    draw();
  };
  const glow = stops => {
    const g = ctx.createRadialGradient(canvas.clientWidth / 2, 0, 0, canvas.clientWidth / 2, 0, R * 2);
    for (const [at, color] of stops) g.addColorStop(at, color);
    return g;
  };
  const draw = () => {
    projection.rotate([lng, -38]);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    ctx.beginPath(); path(sphere); ctx.fillStyle = glow([[0, '#4f8bff'], [.55, '#245ccc'], [1, '#173f94']]); ctx.fill();
    ctx.beginPath(); path(grid); ctx.lineWidth = R * .003; ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.stroke();
    ctx.beginPath(); path(land); ctx.fillStyle = glow([[0, '#a9c6ff'], [.34, '#dce8ff'], [1, '#8fb2f5']]); ctx.fill();
  };
  // Measured rather than hovered: the globe reaches behind the headline's buttons,
  // so it must not take the pointer from them.
  const under = () => {
    if (!mouse) return false;
    const box = canvas.getBoundingClientRect(), area = hero.getBoundingClientRect();
    return mouse[1] < area.bottom && Math.hypot(mouse[0] - box.left - box.width / 2, mouse[1] - box.top - box.width / 2) < R;
  };
  const step = now => {
    frame = requestAnimationFrame(step);
    const over = under();
    // 30 frames a second is plenty at the idle speed.
    if (!over && speed < IDLE * 1.5 && now - last < 30) return;
    const dt = Math.min(.1, Math.max(0, (now - last) / 1000));
    last = now;
    held = over ? held + dt : 0;
    const goal = over ? Math.min(TOP, HOVER * GAIN ** held) : IDLE;
    speed += (goal - speed) * (1 - Math.exp(-dt / EASE));
    lng = (lng + speed * dt) % 360;
    draw();
  };
  const sync = () => {
    cancelAnimationFrame(frame); frame = 0;
    canvas.hidden = calm.matches; still.hidden = !calm.matches;
    if (shown && !document.hidden && !calm.matches) { last = performance.now(); frame = requestAnimationFrame(step); }
  };

  addEventListener('pointermove', event => { mouse = event.pointerType === 'touch' ? null : [event.clientX, event.clientY]; }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { mouse = null; });
  addEventListener('blur', () => { mouse = null; });

  fetch('/data/countries.json').then(r => { if (!r.ok) throw new Error('countries'); return r.json(); }).then(world => {
    land = world;
    still.after(canvas);
    resize();
    sync();
    new ResizeObserver(resize).observe(canvas);
    new IntersectionObserver(([entry]) => { shown = entry.isIntersecting; sync(); }).observe(hero);
    document.addEventListener('visibilitychange', sync);
    calm.addEventListener('change', sync);
  }).catch(() => {});   // the still globe is already showing
}
