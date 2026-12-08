/**
 * ZOOMIA — Cloudflare Worker for zoomia.cc
 *
 * Why this exists: the store backend only accepts requests that arrive with no
 * browser Origin header, or from its own hosted domain. A page served from
 * zoomia.cc sends Origin: https://zoomia.cc, which is refused. So the browser
 * talks to this Worker on its own domain instead, and the Worker forwards the
 * request server-side with the Origin header removed.
 *
 * Deploy: Cloudflare dashboard → Workers & Pages → Create → paste this file →
 * Deploy. Then add a route:  zoomia.cc/cloud-api/*
 *
 * The path after /cloud-api is appended to the backend's /.cloud/ prefix, so
 * /cloud-api/database/rest/colourways becomes /.cloud/database/rest/colourways.
 */

const UPSTREAM = 'https://zoomia.app.workbuddy.host';
const PREFIX = '/cloud-api';

// Headers that must not be forwarded upstream: the Origin is the whole reason
// this proxy exists, and the Cookie/Host pair belongs to this domain only.
const STRIP = new Set(['origin', 'host', 'cookie', 'referer']);

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith(PREFIX)) {
      return new Response('Not found', { status: 404 });
    }

    // The SDK appends its own /.cloud/ prefix to the configured endpoint, so
    // the path after /cloud-api already reads /.cloud/... and is forwarded as
    // it stands:  /cloud-api/.cloud/database/rest/colourways
    //           -> https://zoomia.app.workbuddy.host/.cloud/database/rest/colourways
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

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: out,
    });
  },
};
