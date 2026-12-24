# Contact form backend (and PostHog proxy)

The "Want to work with us?" form on ouconstruct.com posts to `https://ouconstruct.com/api/contact`. A Cloudflare
Worker (this folder) answers that path before the request reaches the site on TRENT. The Worker:

1. checks the Cloudflare Turnstile token (the spam check under the form) and a hidden honeypot field;
2. emails the message to every address in `CONTACT_TO` (comma-separated) from `website@contact.ouconstruct.com` through Cloudflare Email Sending
   (`send_email` binding), with the visitor in Reply-To, so Reply answers them;
3. returns `{ "ok": true }` or `{ "error": "..." }`; the form shows either result and keeps the text on failure.

**Nothing expires.** The binding needs no credential and the Turnstile secret has no end date. The old backend
(Azure Function `ouc-functions`, Microsoft Graph) broke when its client secret expired.

**Free plan limit:** Email Sending on Workers Free sends only to *verified* destination addresses. The recipient
is verified once (Cloudflare emails it a link). Changing the recipient means verifying the new address first.

## PostHog proxy

The same Worker answers `ouconstruct.com/ingest/*` and passes it to PostHog US (`us.i.posthog.com`, static files from
`us-assets.i.posthog.com`, cached at the edge). The snippet in `public/index.html` uses `api_host: '/ingest'`. This is
PostHog's recommended reverse proxy: ad blockers block posthog.com but not the site's own domain.

## Set up / deploy

```sh
npm ci
CLOUDFLARE_API_TOKEN=... ./setup.sh dave@ouconstruct.com,office@ouconstruct.com   # re-runnable; prints the Turnstile site key
```

`setup.sh` lists the token permissions. Code-only changes later: `CLOUDFLARE_API_TOKEN=... npm run deploy`.
Check types and bundle without deploying: `npm run check`. Live logs: `npx wrangler tail`.

The apex `ouconstruct.com` MX/SPF records (Microsoft 365) are not touched: Email Sending's records live under
`cf-bounce.contact.ouconstruct.com`.
