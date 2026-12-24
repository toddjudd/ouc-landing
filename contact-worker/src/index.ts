/**
 * ouconstruct.com edge Worker: the contact form backend, plus the PostHog analytics proxy.
 *
 * PostHog: https://ouconstruct.com/ingest/* is passed to PostHog US (us.i.posthog.com, static files from
 * us-assets.i.posthog.com). PostHog recommends this first-party path: ad blockers drop requests to posthog.com.
 *
 * Route: POST https://ouconstruct.com/api/contact (same origin as the site, so no CORS).
 * Checks the Turnstile token, then emails the message to CONTACT_TO through Cloudflare Email Sending
 * (binding EMAIL). The visitor's address goes in Reply-To, so hitting Reply answers them directly.
 *
 * Nothing here expires: the send_email binding needs no credential, and the Turnstile secret has no
 * expiry date. (The old Azure Function stopped working when its Microsoft Graph client secret expired.)
 */

interface EmailAddress {
  email: string;
  name?: string;
}

interface SendEmail {
  send(message: {
    from: string | EmailAddress;
    to: string | string[];
    subject: string;
    text: string;
    replyTo?: string | EmailAddress;
  }): Promise<unknown>;
}

export interface Env {
  EMAIL: SendEmail;
  CONTACT_TO: string;
  CONTACT_FROM: string;
  /** Comma-separated host names the form may be posted from (checked against the Origin header). */
  ALLOWED_HOSTS: string;
  TURNSTILE_SECRET: string;
}

interface ContactRequest {
  fullName?: unknown;
  email?: unknown;
  phoneNumber?: unknown;
  message?: unknown;
  /** Honeypot: a hidden field people never fill in. */
  website?: unknown;
  turnstileToken?: unknown;
}

const LIMITS = { fullName: 100, email: 254, phoneNumber: 40, message: 5000 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** One line, no control characters: safe for a header such as Subject. */
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

async function verifyTurnstile(
  token: string,
  secret: string,
  ip: string | null
): Promise<boolean> {
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) return false;
  // The widget itself is limited to our domains in Cloudflare, so success is enough.
  const out = (await res.json()) as { success: boolean };
  return out.success === true;
}

/** IndexNow key (Bing and others): proves we own the site when submitting URLs. Public by design. */
const INDEXNOW_KEY = '448286fc47d7c0240146241303e0b4a1';

const POSTHOG_API_HOST = 'us.i.posthog.com';
const POSTHOG_ASSET_HOST = 'us-assets.i.posthog.com';

async function posthogProxy(request: Request, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/ingest/, '') + url.search;

  if (url.pathname.startsWith('/ingest/static/')) {
    const cache = caches.default;
    const cached = await cache.match(request);
    if (cached) return cached;
    const res = await fetch(`https://${POSTHOG_ASSET_HOST}${path}`);
    if (res.ok) ctx.waitUntil(cache.put(request, res.clone()));
    return res;
  }

  const headers = new Headers(request.headers);
  headers.delete('cookie');
  headers.set('host', POSTHOG_API_HOST);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) headers.set('x-forwarded-for', ip); // keeps PostHog's visitor location right
  return fetch(`https://${POSTHOG_API_HOST}${path}`, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? null : request.body,
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const reqUrl = new URL(request.url);
    // One canonical host for search engines: www.ouconstruct.com/* -> https://ouconstruct.com/* (308 keeps POSTs).
    if (reqUrl.hostname === 'www.ouconstruct.com') {
      reqUrl.hostname = 'ouconstruct.com';
      reqUrl.protocol = 'https:';
      const code = request.method === 'GET' || request.method === 'HEAD' ? 301 : 308;
      return Response.redirect(reqUrl.toString(), code);
    }
    if (reqUrl.pathname === `/${INDEXNOW_KEY}.txt`) {
      return new Response(INDEXNOW_KEY, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    if (reqUrl.pathname.startsWith('/ingest/')) {
      return posthogProxy(request, ctx);
    }
    if (request.method !== 'POST') {
      return json(405, { error: 'Method not allowed' });
    }

    const allowedHosts = env.ALLOWED_HOSTS.split(',').map((h) => h.trim());
    const origin = request.headers.get('origin');
    if (origin) {
      let host = '';
      try {
        host = new URL(origin).hostname;
      } catch {
        /* bad Origin header */
      }
      if (!allowedHosts.includes(host)) return json(403, { error: 'Forbidden' });
    }

    let body: ContactRequest;
    try {
      body = (await request.json()) as ContactRequest;
    } catch {
      return json(400, { error: 'Invalid request' });
    }

    // Bots fill every field; quietly pretend it worked.
    if (str(body.website)) return json(200, { ok: true });

    const fullName = oneLine(str(body.fullName));
    const email = oneLine(str(body.email));
    const phoneNumber = oneLine(str(body.phoneNumber));
    const message = str(body.message);
    const token = str(body.turnstileToken);

    if (
      fullName.length < 2 ||
      fullName.length > LIMITS.fullName ||
      email.length > LIMITS.email ||
      !EMAIL_RE.test(email) ||
      phoneNumber.length > LIMITS.phoneNumber ||
      !message ||
      message.length > LIMITS.message
    ) {
      return json(400, { error: 'Please check the form and try again.' });
    }

    if (!token) return json(400, { error: 'Please complete the verification.' });
    const human = await verifyTurnstile(
      token,
      env.TURNSTILE_SECRET,
      request.headers.get('cf-connecting-ip')
    );
    if (!human) {
      return json(403, { error: 'Verification failed. Please try again.' });
    }

    const text = [
      'New message from the ouconstruct.com contact form.',
      '',
      `Name:  ${fullName}`,
      `Email: ${email}`,
      `Phone: ${phoneNumber || '(not given)'}`,
      '',
      message,
      '',
      '--',
      'Reply to this email to answer them directly.',
    ].join('\n');

    try {
      await env.EMAIL.send({
        from: { email: env.CONTACT_FROM, name: 'ouconstruct.com contact form' },
        to: env.CONTACT_TO.split(',').map((a) => a.trim()).filter(Boolean),
        replyTo: { email, name: fullName },
        subject: `Website contact: ${fullName}`,
        text,
      });
    } catch (err) {
      console.error('send failed', err);
      return json(502, { error: 'Your message could not be sent. Please try again later.' });
    }

    return json(200, { ok: true });
  },
};
