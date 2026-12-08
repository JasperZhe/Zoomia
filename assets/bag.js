/* ZOOMIA — shopping bag.
 *
 * A plain client-side bag kept in localStorage. It holds only what the
 * visitor chose (slug + quantity); the price and the stock are always read
 * from the database at checkout, so a stale bag can never buy at a stale
 * price. Nothing secret lives here.
 */
const KEY = 'zoomia.bag.v1';
const MAX_QTY = 10;
const listeners = new Set();

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((l) => l && typeof l.slug === 'string')
      .map((l) => ({ slug: l.slug, qty: Math.max(1, Math.min(MAX_QTY, Number(l.qty) || 1)) }));
  } catch (e) {
    return [];
  }
}

function write(lines) {
  try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch (e) { /* private mode */ }
  listeners.forEach((fn) => fn(lines));
}

export function getBag() { return read(); }

export function count() {
  return read().reduce((n, l) => n + l.qty, 0);
}

export function add(slug, qty = 1) {
  const lines = read();
  const hit = lines.find((l) => l.slug === slug);
  if (hit) hit.qty = Math.min(MAX_QTY, hit.qty + qty);
  else lines.push({ slug, qty: Math.min(MAX_QTY, qty) });
  write(lines);
  return lines;
}

export function setQty(slug, qty) {
  const lines = read();
  const n = Number(qty);
  if (!Number.isFinite(n) || n < 1) { return remove(slug); }
  const hit = lines.find((l) => l.slug === slug);
  if (hit) hit.qty = Math.min(MAX_QTY, Math.round(n));
  write(lines);
  return lines;
}

export function remove(slug) {
  write(read().filter((l) => l.slug !== slug));
}

export function clear() { write([]); }

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* keep every open tab in step */
window.addEventListener('storage', (e) => {
  if (e.key === KEY) listeners.forEach((fn) => fn(read()));
});

/* the header button's badge, on every page that has one */
export function bindBadge(el) {
  if (!el) return;
  const paint = () => {
    const n = count();
    el.textContent = String(n);
    el.classList.toggle('is-on', n > 0);
    const btn = el.closest('a,button');
    if (btn) btn.setAttribute('aria-label', `Shopping bag, ${n} item${n === 1 ? '' : 's'}`);
  };
  paint();
  onChange(paint);
}
