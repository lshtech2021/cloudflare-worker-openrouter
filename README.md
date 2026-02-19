# OpenRouter Proxy Cloudflare Worker (server-side OpenRouter key + client token validation)

This Worker proxies POST requests to openrouter.ai. Clients authenticate with a client token sent in the `Authorization: Bearer <CLIENT_TOKEN>` header. The Worker validates the client token against a server-configured list and — if valid — uses a server-stored OpenRouter API key to call openrouter.ai, keeping the OpenRouter API key hidden from clients.

Important: Keep your OPENROUTER_API_KEY and ALLOWED_CLIENT_TOKENS secret.

## Behavior
- Allowed methods: POST, OPTIONS
- Client must send `Authorization: Bearer <CLIENT_TOKEN>`.
- Worker validates <CLIENT_TOKEN> against `ALLOWED_CLIENT_TOKENS` (server-side secret).
- If validation succeeds, Worker calls OpenRouter using server secret `OPENROUTER_API_KEY` and forwards the client's body, path, and query.
- Worker strips the client Authorization when forwarding and injects `Authorization: Bearer <OPENROUTER_API_KEY>`.
- CORS: The worker sets `Access-Control-Allow-Origin` to `env.ALLOWED_ORIGIN` if present, otherwise echoes request origin or `*`.

## Setup
1. Install wrangler and log in:
   https://developers.cloudflare.com/workers/cli-wrangler/

2. Add the files to your project (src/index.js, wrangler.toml).

3. Set secrets (do NOT commit these):
   - Set server OpenRouter key:
     wrangler secret put OPENROUTER_API_KEY
     (paste your OpenRouter API key)

   - Set allowed client tokens (comma, space or newline separated), for example:
     wrangler secret put ALLOWED_CLIENT_TOKENS
     token1,token2,token3

   - (Optional) Set ALLOWED_ORIGIN for stricter CORS:
     wrangler secret put ALLOWED_ORIGIN
     https://your.web.app

4. Publish:
   wrangler publish

## Example client request
Assume worker deployed at https://my-proxy.workers.dev, client token is CLIENT_TOKEN_ABC:

curl:
curl -X POST "https://my-proxy.workers.dev/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer CLIENT_TOKEN_ABC" \
  --data '{"model":"...","input":"..."}'

Notes:
- Client does NOT send the OpenRouter API key. The Worker uses its own server-side OPENROUTER_API_KEY to authenticate with openrouter.ai.
- The path and query you call on the worker are forwarded to openrouter.ai. For example calling /v1/chat/completions on the worker forwards to https://openrouter.ai/v1/chat/completions.

## Security recommendations
- Use strong, unpredictable client tokens and rotate them periodically.
- Prefer issuing short-lived tokens (JWTs) and validating signature in the Worker for stronger security; I can add JWT validation if you want.
- Set ALLOWED_ORIGIN to restrict browser origins.
- Consider rate-limiting per client token (requires persistent storage or an external rate-limit service).

## Next steps (optional)
- Add per-token rate limiting or quotas.
- Swap from static tokens to JWT validation (verify signature, expiry).
- Validate request payloads before forwarding (to prevent abuse).