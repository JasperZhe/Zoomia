/**
 * ZOOMIA — Cloudflare Worker for zoomia.cc
 *
 * Two jobs:
 *
 * 1. Proxy. The store backend only answers requests that arrive with no
 *    browser Origin header, or from its own hosted domain. A page served from
 *    zoomia.cc sends Origin: https://zoomia.cc, which is refused. So the
 *    browser talks to this Worker on its own domain and the Worker forwards
 *    the request server-side with the Origin header removed.
 *
 * 2. Order alert. The database cannot send email, so this Worker watches the
 *    one call that creates an order and, when the backend confirms it, emails
 *    the shop owner. Only a genuine order gets this far: a request that fails
 *    validation never produces a success response, so it never alerts.
 *
 * Deploy: Workers & Pages → your Worker → Edit code → paste → Deploy
 * Route:  zoomia.cc/cloud-api/*
 *
 * Settings → Variables and Secrets (secrets are encrypted, never in this file):
 *   RESEND_API_KEY   secret   from resend.com → API Keys
 *   NOTIFY_TO        plain    where the alert goes, e.g. you@example.com
 *   NOTIFY_FROM      plain    optional, defaults to onboarding@resend.dev
 */

const UPSTREAM = 'https://zoomia.app.workbuddy.host';
const PREFIX = '/cloud-api';
const ORDER_RPC = '/rpc/place_cart_order';

// Headers that must not be forwarded upstream: the Origin is the whole reason
// this proxy exists, and the Cookie/Host pair belongs to this domain only.
const STRIP = new Set(['origin', 'host', 'cookie', 'referer']);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith(PREFIX)) {
      return new Response('Not found', { status: 404 });
    }

    // The SDK appends its own /.cloud/ prefix to the configured endpoint, so
    // the path after /cloud-api already reads /.cloud/... and is forwarded as
    // it stands.
    const rest = url.pathname.slice(PREFIX.length) || '/';
    const target = new URL(UPSTREAM + rest);
    target.search = url.search;

    const headers = new Headers();
    for (const [k, v] of request.headers) {
      if (!STRIP.has(k.toLowerCase())) headers.set(k, v);
    }

    const hasBody = !['GET', 'HEAD'].includes(request.method);

    const upstream = await fetch(target.toString(), {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });

    // Pass the answer back unchanged apart from the CORS headers, which are
    // no longer needed now that the call is same-origin.
    const out = new Headers(upstream.headers);
    out.delete('access-control-allow-origin');
    out.delete('access-control-allow-credentials');
    out.delete('access-control-allow-headers');
    out.delete('access-control-allow-methods');
    out.delete('access-control-expose-headers');
    out.delete('access-control-max-age');

    const isOrder = request.method === 'POST' && rest.endsWith(ORDER_RPC);

    if (isOrder && upstream.ok) {
      // Read a copy, so the customer still gets the untouched original stream.
      const text = await upstream.clone().text();
      let order = null;
      try { order = JSON.parse(text); } catch (e) { order = null; }
      // a real order always carries an order number; anything else is not one
      if (order && order.order_no) {
        ctx.waitUntil(notify(env, order));
      }
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: out,
    });
  },
};

/* ------------------------------------------------------------------ alert */

function pkr(n) {
  return 'Rs ' + Number(n || 0).toLocaleString('en-PK');
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function notify(env, o) {
  const key = env.RESEND_API_KEY;
  const to = env.NOTIFY_TO;
  if (!key || !to) {
    console.log('order alert skipped: RESEND_API_KEY or NOTIFY_TO is not set');
    return;
  }

  const items = (o.items || []).map((it) =>
    `<tr>
       <td style="padding:6px 0">${esc(it.name)}</td>
       <td style="padding:6px 0;text-align:center">${esc(it.qty)}</td>
       <td style="padding:6px 0;text-align:right">${esc(pkr(it.unit_price))}</td>
       <td style="padding:6px 0;text-align:right">${esc(pkr(it.unit_price * it.qty))}</td>
     </tr>`).join('');

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;
                color:#141210;max-width:560px">
      <h2 style="margin:0 0 4px;font-weight:600">New order</h2>
      <p style="margin:0 0 18px;color:#6E675C">${esc(o.order_no)} &middot; cash on delivery</p>

      <table style="width:100%;border-collapse:collapse;margin-bottom:14px">
        <thead>
          <tr style="border-bottom:1px solid #ddd;color:#6E675C;font-size:12px;
                     text-transform:uppercase;letter-spacing:.06em">
            <th style="text-align:left;padding:6px 0">Colourway</th>
            <th style="padding:6px 0">Qty</th>
            <th style="text-align:right;padding:6px 0">Each</th>
            <th style="text-align:right;padding:6px 0">Total</th>
          </tr>
        </thead>
        <tbody>${items}</tbody>
      </table>

      <p style="margin:0 0 6px">Subtotal: <b>${esc(pkr(o.subtotal))}</b></p>
      <p style="margin:0 0 6px">Delivery: <b>${esc(pkr(o.shipping_fee))}</b></p>
      <p style="margin:0 0 20px;font-size:18px">Total: <b>${esc(pkr(o.total))}</b></p>

      <h3 style="margin:0 0 8px;font-size:13px;text-transform:uppercase;
                 letter-spacing:.08em;color:#6E675C">Customer</h3>
      <p style="margin:0 0 4px"><b>${esc(o.customer_name)}</b></p>
      <p style="margin:0 0 4px">Phone: <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></p>
      <p style="margin:0 0 4px">Email: ${esc(o.email)}
        <span style="color:#6E675C">(not verified)</span></p>
      <p style="margin:0 0 4px">City: ${esc(o.city)}</p>
      <p style="margin:0 0 4px">Address: ${esc(o.address)}</p>
      ${o.note ? `<p style="margin:8px 0 0;color:#6E675C">Note: ${esc(o.note)}</p>` : ''}

      <p style="margin:22px 0 0">
        <a href="https://zoomia.cc/admin"
           style="display:inline-block;padding:10px 20px;border-radius:999px;
                  background:#141210;color:#F4EFE6;text-decoration:none;font-size:13px">
          Open the back office
        </a>
      </p>
    </div>`;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.NOTIFY_FROM || 'ZOOMIA <onboarding@resend.dev>',
        to: [to],
        subject: `New order ${o.order_no} — ${pkr(o.total)}`,
        html,
      }),
    });
    if (!res.ok) {
      console.log('order alert failed:', res.status, await res.text());
    }
  } catch (e) {
    // never let a failed alert affect the customer's order
    console.log('order alert threw:', e && e.message);
  }
}
