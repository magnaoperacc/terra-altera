// Shared by both demos. Runs once the demo is close to being on screen.
function whenNear(element, run) {
  const watch = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) { watch.disconnect(); run(); }
  }, { rootMargin: '600px' });
  watch.observe(element);
}

// Drag, pinch, wheel and keyboard for a canvas.
function mapInput(canvas, { turn, zoom, tap, hover }) {
  const points = new Map();
  let travel = 0;
  let spread = 0;
  const at = event => {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const gap = () => { const [a, b] = [...points.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  canvas.addEventListener('pointerdown', event => {
    if (!points.size) travel = 0;
    points.set(event.pointerId, at(event));
    canvas.setPointerCapture(event.pointerId);
    if (points.size === 2) { spread = gap(); travel = 99; }
  });
  canvas.addEventListener('pointermove', event => {
    const now = at(event);
    const last = points.get(event.pointerId);
    if (!last) { hover?.(now); return; }
    points.set(event.pointerId, now);
    if (points.size === 2) { const next = gap(); if (spread) zoom(next / spread); spread = next; return; }
    const dx = now[0] - last[0], dy = now[1] - last[1];
    travel += Math.hypot(dx, dy);
    if (travel > 4) turn(dx, dy);
  });
  const end = event => {
    if (!points.delete(event.pointerId)) return;
    if (event.type === 'pointerup' && travel <= 4 && !points.size) tap(at(event));
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => hover?.(null));
  // Plain scrolling keeps moving the page; hold Ctrl or Cmd (or pinch a trackpad) to zoom.
  canvas.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoom(Math.exp(-event.deltaY * .004));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const step = { ArrowLeft: [30, 0], ArrowRight: [-30, 0], ArrowUp: [0, 30], ArrowDown: [0, -30] }[event.key];
    if (step) turn(...step);
    else if (event.key === '+' || event.key === '=') zoom(1.2);
    else if (event.key === '-') zoom(1 / 1.2);
    else return;
    event.preventDefault();
  });
}
