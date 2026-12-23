// Motion only: intro loader, scroll reveals and the hero picture. Nothing here holds data.
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Counts 000 to 100 once per browser session. Any key or click skips it. */
export function intro(mark, brand, tagline, label) {
  if (calm || sessionStorage.getItem('intro')) return Promise.resolve();
  sessionStorage.setItem('intro', '1');
  return new Promise((done) => {
    const el = document.createElement('div');
    el.className = 'intro'; el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `<div class="intro-c"><p class="intro-b">${mark}${brand}</p><p>${tagline}</p></div><div class="intro-p"><div class="intro-t"><i></i></div><div class="intro-n"><span>${label}</span><span class="num">000</span></div></div>`;
    document.body.append(el);
    const bar = el.querySelector('i'), n = el.querySelector('.num'), t0 = performance.now();
    let over = false;
    const end = () => { if (over) return; over = true; removeEventListener('keydown', end); el.classList.add('out'); done(); setTimeout(() => el.remove(), 750); };
    el.addEventListener('click', end); addEventListener('keydown', end); setTimeout(end, 2500);
    (function tick(t) {
      if (over) return;
      const k = Math.min(1, Math.max(0, (t - t0) / 1300)), v = Math.round(100 * (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2));
      bar.style.width = `${v}%`; n.textContent = String(v).padStart(3, '0');
      if (k < 1) requestAnimationFrame(tick); else end();
    })(t0);
  });
}

let seen;
/** Fades sections in once. `still` shows everything at once (used when a page is only refreshed). */
export function reveal(still) {
  seen?.disconnect();
  const all = [...document.querySelectorAll('.rv')];
  if (still || calm) { all.forEach((e) => e.classList.add('in', 'still')); return; }
  seen = new IntersectionObserver((list) => { for (const x of list) if (x.isIntersecting) { x.target.classList.add('in'); seen.unobserve(x.target); } }, { rootMargin: '0px 0px -6% 0px' });
  all.forEach((e) => seen.observe(e));
}

let stopHero;
/** Loose dots (questions) by default; the pointer paints the same dots linked up (evidence). Drawn in code, no photo. */
export function hero(box) {
  stopHero?.(); stopHero = null;
  if (!box) return;
  const base = box.querySelector('.h-base'), top = box.querySelector('.h-top'), b = base.getContext('2d'), c = top.getContext('2d');
  const cover = document.createElement('canvas'), brush = document.createElement('canvas'), dpr = Math.min(devicePixelRatio || 1, 2), R = 143 * dpr;
  brush.width = brush.height = Math.ceil(R * 2);
  let W = 0, H = 0, last = null, queue = [], idle = 999, raf = 0, touched = false, started = performance.now();
  const seeded = (s) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  function paint() {
    const r = box.getBoundingClientRect();
    W = Math.round(r.width * dpr); H = Math.round(r.height * dpr);
    if (!W || !H) return;
    for (const x of [base, top, cover]) { x.width = W; x.height = H; }
    const rnd = seeded(77), n = Math.round(Math.min(190, 40 + (r.width * r.height) / 7500)), gap = 44 * dpr, p = [];
    for (let k = 0; p.length < n && k < n * 30; k++) { const q = { x: rnd() * W, y: rnd() * H, s: (1.6 + rnd() ** 3 * 9) * dpr, hot: rnd() < 0.12 }; if (p.every((o) => Math.hypot(o.x - q.x, o.y - q.y) > gap)) p.push(q); }
    const g = b.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#ecebe9'); g.addColorStop(1, '#c9c9c9'); b.fillStyle = g; b.fillRect(0, 0, W, H);
    for (const q of p) { b.beginPath(); b.arc(q.x, q.y, q.s, 0, 7); b.fillStyle = q.s > 6 * dpr ? 'rgba(17,17,17,.1)' : 'rgba(17,17,17,.24)'; b.fill(); }
    const v = cover.getContext('2d'); v.fillStyle = '#0a0a0a'; v.fillRect(0, 0, W, H);
    v.lineWidth = 1.1 * dpr;
    p.forEach((q, i) => { for (const o of p.map((o, j) => ({ o, j, d: Math.hypot(o.x - q.x, o.y - q.y) })).filter((z) => z.j !== i).sort((x, y) => x.d - y.d).slice(0, 3)) { v.beginPath(); v.moveTo(q.x, q.y); v.lineTo(o.o.x, o.o.y); v.strokeStyle = q.hot || o.o.hot ? 'rgba(207,128,71,.75)' : 'rgba(255,255,255,.26)'; v.stroke(); } });
    for (const q of p) { v.beginPath(); v.arc(q.x, q.y, q.s + 1.5 * dpr, 0, 7); v.fillStyle = q.hot ? '#cf8047' : '#f1f0ee'; v.fill(); }
  }
  paint();
  const ro = new ResizeObserver(paint); ro.observe(box);
  if (calm) { stopHero = () => ro.disconnect(); return; }
  const add = (x, y) => {
    if (x < -R || y < -R || x > W + R || y > H + R) { last = null; return; }
    if (last) { const d = Math.hypot(x - last.x, y - last.y), n = Math.min(60, Math.ceil(d / Math.max(R * 0.3, 1))); for (let i = 1; i <= n; i++) queue.push([last.x + ((x - last.x) * i) / n, last.y + ((y - last.y) * i) / n]); } else queue.push([x, y]);
    last = { x, y };
  };
  const move = (e) => { if (!touched) { touched = true; last = null; } const r = box.getBoundingClientRect(); add((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr); };
  function stamp(x, y) {
    const k = brush.getContext('2d'), d = brush.width;
    k.globalCompositeOperation = 'source-over'; k.clearRect(0, 0, d, d);
    const g = k.createRadialGradient(R, R, 0, R, R, R); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.55, 'rgba(255,255,255,.82)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    k.fillStyle = g; k.fillRect(0, 0, d, d); k.globalCompositeOperation = 'source-in'; k.drawImage(cover, x - R, y - R, d, d, 0, 0, d, d); c.drawImage(brush, x - R, y - R);
  }
  function tick(t) {
    raf = requestAnimationFrame(tick);
    // One short pass across the picture shows what the pointer does.
    const k = (t - started - 700) / 2600;
    if (!touched && k > 0 && k < 1 && W > 900 * dpr) add(W * (0.42 + 0.5 * k), H * (0.72 - 0.35 * Math.sin(k * 3)));
    if (queue.length) idle = 0; else if (++idle > 120) return;
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = `rgba(0,0,0,${queue.length ? 0.016 : Math.min(0.016 + idle * 0.004, 0.5)})`; c.fillRect(0, 0, W, H); c.globalCompositeOperation = 'source-over';
    for (const q of queue) stamp(...q);
    queue = [];
    if (idle === 120) c.clearRect(0, 0, W, H);
  }
  raf = requestAnimationFrame(tick); addEventListener('pointermove', move);
  stopHero = () => { cancelAnimationFrame(raf); removeEventListener('pointermove', move); ro.disconnect(); };
}
