/* ZOOMIA — cookie notice.
 *
 * A one-line bar asking the visitor to accept the storage the site uses. It
 * states plainly what is stored, because there is nothing to hide: the site
 * sets no advertising or tracking cookies at all, and the only thing it keeps
 * in the browser is the shopping bag.
 *
 * The choice itself is remembered in localStorage rather than in a cookie, so
 * accepting the notice does not itself set one.
 *
 * To remove the notice, delete this file and the <script> tag that loads it
 * from index.html, bag.html and checkout.html.
 */
const KEY = 'zoomia.cookies.v1';

const COPY = {
  title: 'Cookies',
  body: 'Your shopping bag is kept in this browser. No advertising or tracking cookies.',
  accept: 'Accept',
};

function remembered() {
  try { return localStorage.getItem(KEY) === 'accepted'; } catch (e) { return false; }
}

function remember() {
  try { localStorage.setItem(KEY, 'accepted'); } catch (e) { /* private mode: show again next time */ }
}

const CSS = `
.cn{position:fixed;left:0;right:0;bottom:0;z-index:80;
  display:flex;align-items:center;gap:18px;flex-wrap:wrap;
  padding:14px 22px calc(14px + env(safe-area-inset-bottom,0px));
  background:rgba(20,18,16,.94);color:#F4EFE6;
  font-family:"Inter",system-ui,-apple-system,"Segoe UI",sans-serif;
  font-size:13px;line-height:1.55;
  box-shadow:0 -1px 0 rgba(244,239,230,.14);
  transform:translateY(100%);transition:transform .45s cubic-bezier(.22,.61,.36,1)}
.cn.is-in{transform:translateY(0)}
.cn__t{font-weight:600;letter-spacing:.02em}
.cn__b{flex:1 1 260px;min-width:0;opacity:.86}
.cn__btn{flex:0 0 auto;height:38px;padding:0 22px;border:0;border-radius:999px;
  background:#F4EFE6;color:#141210;font:inherit;font-size:13px;letter-spacing:.03em;
  cursor:pointer;transition:opacity .25s}
.cn__btn:hover{opacity:.86}
.cn__btn:focus-visible{outline:2px solid #A8823C;outline-offset:2px}
body.has-cookie-bar{padding-bottom:78px}
@media(max-width:560px){
  .cn{gap:10px;padding:11px 14px calc(11px + env(safe-area-inset-bottom,0px));font-size:12px}
  .cn__b{flex-basis:100%}
  .cn__btn{width:100%;height:36px}
  body.has-cookie-bar{padding-bottom:128px}
}`;

export function showCookieNotice() {
  if (remembered()) return;
  if (document.querySelector('.cn')) return;

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.className = 'cn';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', COPY.title);

  const title = document.createElement('span');
  title.className = 'cn__t';
  title.textContent = COPY.title;

  const body = document.createElement('span');
  body.className = 'cn__b';
  body.textContent = COPY.body;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cn__btn';
  btn.textContent = COPY.accept;

  bar.append(title, body, btn);
  document.body.appendChild(bar);
  document.body.classList.add('has-cookie-bar');

  const close = () => {
    remember();
    bar.classList.remove('is-in');
    document.body.classList.remove('has-cookie-bar');
    // remove it from the page once it has slid away
    setTimeout(() => { bar.remove(); style.remove(); }, 500);
  };

  btn.addEventListener('click', close);

  // let it paint in its hidden position first, so the slide actually runs
  requestAnimationFrame(() => requestAnimationFrame(() => bar.classList.add('is-in')));
}

showCookieNotice();
