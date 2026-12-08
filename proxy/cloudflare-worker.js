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
        // two separate letters; one failing must not stop the other
        ctx.waitUntil(Promise.allSettled([
          notifyOwner(env, order),
          notifyCustomer(env, order),
        ]));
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

async function send(env, payload) {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.NOTIFY_FROM || 'ZOOMIA <onboarding@resend.dev>',
        ...payload,
      }),
    });
    if (!res.ok) {
      console.log('email failed:', payload.subject, res.status, await res.text());
    }
  } catch (e) {
    // never let a failed email affect the customer's order
    console.log('email threw:', payload.subject, e && e.message);
  }
}

function itemRows(o) {
  return (o.items || []).map((it) =>
    `<tr>
       <td style="padding:6px 0">${esc(it.name)}</td>
       <td style="padding:6px 0;text-align:center">${esc(it.qty)}</td>
       <td style="padding:6px 0;text-align:right">${esc(pkr(it.unit_price))}</td>
       <td style="padding:6px 0;text-align:right">${esc(pkr(it.unit_price * it.qty))}</td>
     </tr>`).join('');
}

function itemTable(o) {
  return `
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
        <tbody>${itemRows(o)}</tbody>
      </table>`;
}

function totals(o) {
  return `
      <p style="margin:0 0 6px">Subtotal: <b>${esc(pkr(o.subtotal))}</b></p>
      <p style="margin:0 0 6px">Delivery: <b>${esc(pkr(o.shipping_fee))}</b></p>
      <p style="margin:0 0 20px;font-size:18px">Total: <b>${esc(pkr(o.total))}</b></p>`;
}

/* A plain-text twin for every letter. Mail that is HTML only scores worse
   with spam filters, and a new domain has no reputation to fall back on. */
function plain(o) {
  const lines = (o.items || []).map((it) =>
    `${it.name} x ${it.qty}  ${pkr(it.unit_price)} each  ${pkr(it.unit_price * it.qty)}`
  ).join('\n');

  return `Order number: ${o.order_no}

${lines}

Subtotal: ${pkr(o.subtotal)}
Delivery: ${pkr(o.shipping_fee)}
Total: ${pkr(o.total)}

Delivering to:
${o.address}
${o.city}
${o.phone}${o.note ? '\nNote: ' + o.note : ''}`;
}

/* ---- the shop owner ---- */
async function notifyOwner(env, o) {
  if (!env.RESEND_API_KEY || !env.NOTIFY_TO) {
    console.log('owner alert skipped: RESEND_API_KEY or NOTIFY_TO is not set');
    return;
  }

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;
                color:#141210;max-width:560px">
      <h2 style="margin:0 0 4px;font-weight:600">New order</h2>
      <p style="margin:0 0 18px;color:#6E675C">${esc(o.order_no)} &middot; cash on delivery</p>
      ${itemTable(o)}
      ${totals(o)}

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

  await send(env, {
    to: [env.NOTIFY_TO],
    subject: `New order ${o.order_no} — ${pkr(o.total)}`,
    html,
    text: `New order — cash on delivery

${plain(o)}

Customer: ${o.customer_name}
Email: ${o.email} (not verified)

Open the back office: https://zoomia.cc/admin`,
  });
}

/* ---- the customer ---- */
async function notifyCustomer(env, o) {
  if (!env.RESEND_API_KEY) {
    console.log('customer receipt skipped: RESEND_API_KEY is not set');
    return;
  }
  // the address was typed by the customer and never verified, so it is only
  // checked for shape here; the order itself is confirmed by the shop
  const to = String(o.email || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    console.log('customer receipt skipped: no usable email address');
    return;
  }

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;
                color:#141210;max-width:560px">
      <h2 style="margin:0 0 4px;font-weight:600">Thank you for your order</h2>
      <p style="margin:0 0 18px;color:#6E675C">Hi ${esc(o.customer_name)}, we have received
         your order. Keep this email as your receipt.</p>

      <p style="margin:0 0 4px">Order number</p>
      <p style="margin:0 0 18px;font-family:ui-monospace,Menlo,Consolas,monospace;
                font-size:15px"><b>${esc(o.order_no)}</b></p>

      ${itemTable(o)}
      ${totals(o)}

      <h3 style="margin:0 0 8px;font-size:13px;text-transform:uppercase;
                 letter-spacing:.08em;color:#6E675C">Delivering to</h3>
      <p style="margin:0 0 4px">${esc(o.address)}</p>
      <p style="margin:0 0 4px">${esc(o.city)}</p>
      <p style="margin:0 0 4px">${esc(o.phone)}</p>
      ${o.note ? `<p style="margin:8px 0 0;color:#6E675C">Note: ${esc(o.note)}</p>` : ''}

      <div style="margin-top:20px;padding:13px 15px;border-radius:12px;
                  background:#f6f1e7;font-size:13px;line-height:1.6">
        <b style="display:block;margin-bottom:3px">Cash on delivery</b>
        Please keep <b>${esc(pkr(o.total))}</b> ready for the rider. Nothing is charged online.
      </div>

      <p style="margin:20px 0 0;color:#6E675C;font-size:13px">
        Need to change anything? Reply to this email and quote your order number.
      </p>
      <p style="margin:6px 0 0;color:#6E675C;font-size:13px">ZOOMIA</p>
    </div>`;

  await send(env, {
    to: [to],
    subject: `Your ZOOMIA order ${o.order_no}`,
    html,
    text: `Thank you for your order

Hi ${o.customer_name}, we have received your order. Keep this email as your receipt.

${plain(o)}

Cash on delivery
Please keep ${pkr(o.total)} ready for the rider. Nothing is charged online.

Need to change anything? Reply to this email and quote your order number.

ZOOMIA`,
  });
}
