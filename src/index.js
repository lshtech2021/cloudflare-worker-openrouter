// Cloudflare Worker - validate client token, inject server OpenRouter key,
// and TRUE STREAM the upstream response body chunk-by-chunk to the client.
export default {
  async fetch(request, env, ctx) {
    try {
      const origin = request.headers.get('Origin') || '*';
      const corsHeaders = {
        'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || origin,
        'Access-Control-Allow-Methods': 'POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      };

      // ---- CORS preflight ----
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: { ...corsHeaders, 'Access-Control-Max-Age': '86400' }
        });
      }

      // ---- Only POST ----
      if (request.method !== 'POST') {
        return new Response('Method Not Allowed', {
          status: 405,
          headers: { Allow: 'POST,OPTIONS', ...corsHeaders }
        });
      }

      // ---- Validate client token ----
      const authHeader = request.headers.get('Authorization') || '';
      const clientToken = authHeader.replace(/^\s*Bearer\s+/i, '').trim();
      if (!clientToken) {
        return new Response('Missing Authorization header', {
          status: 401,
          headers: { ...corsHeaders, 'WWW-Authenticate': 'Bearer' }
        });
      }

      const rawAllowed = env.ALLOWED_CLIENT_TOKENS || '';
      const allowedTokens = rawAllowed.split(/[\s,]+/).map(t => t.trim()).filter(Boolean);
      if (allowedTokens.length === 0) {
        return new Response('Server misconfiguration: no client tokens configured', {
          status: 500, headers: corsHeaders
        });
      }
      if (!allowedTokens.includes(clientToken)) {
        return new Response('Forbidden: invalid client token', {
          status: 403, headers: corsHeaders
        });
      }

      // ---- Server OpenRouter key ----
      const serverKey = env.OPENROUTER_API_KEY;
      if (!serverKey) {
        return new Response('Server misconfiguration: OPENROUTER_API_KEY not set', {
          status: 500, headers: corsHeaders
        });
      }

      // ---- Build upstream URL ----
      const base = (env.OPENROUTER_BASE || 'https://openrouter.ai').replace(/\/$/, '');
      const incoming = new URL(request.url);
      const strip = env.STRIP_PATH_PREFIX ? env.STRIP_PATH_PREFIX.replace(/\/$/, '') : '';
      let path = incoming.pathname;
      if (strip && path.startsWith(strip)) {
        path = path.slice(strip.length) || '/';
      }
      const targetUrl = base + path + incoming.search;

      // ---- Prepare forwarded headers ----
      const fwdHeaders = new Headers();
      for (const [k, v] of request.headers.entries()) {
        const kl = k.toLowerCase();
        // Skip hop-by-hop and auth headers
        if (['host', 'authorization', 'connection', 'keep-alive',
             'transfer-encoding', 'upgrade'].includes(kl)) continue;
        fwdHeaders.set(k, v);
      }
      // Inject server OpenRouter key
      fwdHeaders.set('Authorization', `Bearer ${serverKey}`);
      // Ensure content-type is present
      if (!fwdHeaders.has('Content-Type')) {
        fwdHeaders.set('Content-Type', 'application/json');
      }

      // ---- Fetch upstream (streaming) ----
      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers: fwdHeaders,
        body: request.body,
        redirect: 'follow'
      });

      // ---- If upstream has no body, return as-is ----
      if (!upstream.body) {
        return new Response(null, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: { ...corsHeaders }
        });
      }

      // ---- Stream upstream body chunk-by-chunk via TransformStream ----
      const { readable, writable } = new TransformStream();

      // Pipe in background so we can return the readable immediately
      ctx.waitUntil(
        (async () => {
          const reader = upstream.body.getReader();
          const writer = writable.getWriter();
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              await writer.write(value);
            }
          } catch (err) {
            // If client disconnects or upstream errors, abort gracefully
          } finally {
            try { writer.close(); } catch (_) {}
            reader.releaseLock();
          }
        })()
      );

      // ---- Build response headers ----
      const respHeaders = new Headers();

      // Copy safe upstream headers
      const hopByHop = new Set([
        'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
        'te', 'trailer', 'transfer-encoding', 'upgrade'
      ]);
      for (const [k, v] of upstream.headers.entries()) {
        if (hopByHop.has(k.toLowerCase())) continue;
        respHeaders.set(k, v);
      }

      // Ensure streaming-friendly headers
      // If upstream sends text/event-stream (SSE), preserve it
      const upstreamCT = upstream.headers.get('Content-Type') || '';
      if (upstreamCT) {
        respHeaders.set('Content-Type', upstreamCT);
      }
      respHeaders.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      respHeaders.set('X-Accel-Buffering', 'no');       // Nginx: disable buffering
      respHeaders.delete('Content-Length');               // Remove — we're streaming chunks
      respHeaders.delete('Content-Encoding');             // Remove — avoid double compression

      // CORS
      respHeaders.set('Access-Control-Allow-Origin', env.ALLOWED_ORIGIN || origin);
      respHeaders.set('Access-Control-Allow-Methods', 'POST,OPTIONS');
      respHeaders.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');

      // Return the readable stream immediately — client receives chunks as they arrive
      return new Response(readable, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: respHeaders
      });
    } catch (err) {
      return new Response('Proxy error', { status: 502 });
    }
  }
}