export const OUC_FUNCTIONS_URL = process.env
  .REACT_APP_OUC_FUNCTIONS_URL as string;

/** Contact form backend: a Cloudflare Worker on the same origin (repo folder contact-worker/). */
export const CONTACT_API_URL = '/api/contact';

/** Where people can write if the form fails; also the form's recipient. */
export const CONTACT_EMAIL = 'office@ouconstruct.com';

/**
 * Cloudflare Turnstile site key (public by design). Local development uses Cloudflare's
 * always-pass test key, because the real key only works on ouconstruct.com.
 */
export const TURNSTILE_SITE_KEY =
  process.env.NODE_ENV === 'development'
    ? '1x00000000000000000000AA'
    : '0x4AAAAAAG-q5dQSQsQisWtD';
