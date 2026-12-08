/* ZOOMIA — cloud client.
 *
 * One client, shared by the storefront and the back office.
 *
 * The backend only answers requests that arrive without a browser Origin
 * header, or from its own hosted domain. A site served from its own domain
 * therefore has to reach it through a proxy on the same origin, so that the
 * browser sees an ordinary same-origin request and the proxy forwards it
 * server-side. That proxy lives at /cloud-api/* on this site.
 *
 * The publishable key below identifies the app and carries no permissions by
 * itself; the database decides what each caller may read. Nothing secret
 * lives here.
 */
const API_PATH = '/cloud-api';

const PUBLIC_CONFIG = {
  // same origin, so the browser never makes a cross-origin request
  endpoint: (typeof location !== 'undefined' ? location.origin : '') + API_PATH,
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_3O3WFlWdzz16n2i4muP48i_6HzAP0YgTluW8paY5nyb33ZY4fjF3jtY',
};

let clientPromise = null;

/* The SDK is loaded from a CDN with `defer`, so it can still be in flight
   when a module asks for the client. Wait for it instead of failing on a
   slow network. */
function waitForSdk(timeoutMs = 15000) {
  if (window.WorkBuddyCloud) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      if (window.WorkBuddyCloud) { resolve(); return; }
      if (Date.now() - t0 > timeoutMs) {
        reject(new Error('云端组件加载超时，请检查网络后刷新页面。'));
        return;
      }
      setTimeout(tick, 60);
    };
    tick();
  });
}

export function getCloud() {
  if (clientPromise) return clientPromise;
  clientPromise = (async () => {
    await waitForSdk();
    return window.WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: PUBLIC_CONFIG.endpoint,
      oauthRelayBaseUrl: PUBLIC_CONFIG.oauthRelayBaseUrl,
      publishableKey: PUBLIC_CONFIG.publishableKey,
    });
  })();
  // a failed attempt must not be cached, or a retry after a reload is stuck
  clientPromise.catch(() => { clientPromise = null; });
  return clientPromise;
}

export const SDK_URL =
  'https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js';

/* The storefront may only ever ask for these columns. stock_qty, sku and
   cost_pkr are not granted to anonymous callers, so even a hand-edited query
   cannot read them. */
export const PUBLIC_COLUMNS = 'slug, name, hex, price_pkr, in_stock, sort_order';

export function formatPKR(n) {
  return 'Rs ' + Number(n || 0).toLocaleString('en-PK');
}
