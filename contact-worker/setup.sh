#!/usr/bin/env bash
# One-time (and safe to re-run) Cloudflare setup for the contact form, then deploy the Worker.
#
#   CLOUDFLARE_API_TOKEN=... ./setup.sh [recipient@example.com]
#
# Token permissions: Account: Workers Scripts Edit, Email Routing Addresses Edit, Turnstile Edit,
# Account Settings Read. Zone ouconstruct.com: Workers Routes Edit, Email Sending Edit, DNS Edit, Zone Read.
# The token is used only here; the running form needs no credential, so the token may expire afterwards.
#
# What it does (each step is skipped when already done):
#   1. Email Sending on the subdomain contact.ouconstruct.com (records under cf-bounce.contact.*; the apex
#      Microsoft 365 MX/SPF are never touched; this script never calls the Email Routing "enable" endpoint).
#   2. Destination address (the recipient), which Cloudflare must verify: the inbox gets a link to click once.
#   3. Turnstile widget "ouconstruct.com contact form" (managed mode) for ouconstruct.com + www.
#   4. Worker secret TURNSTILE_SECRET, then `wrangler deploy`.
# Prints the Turnstile site key; it belongs in src/config/index.ts (TURNSTILE_SITE_KEY) of the site.
set -euo pipefail
cd "$(dirname "$0")"

: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}"
ZONE_NAME=ouconstruct.com
SUBDOMAIN=contact.ouconstruct.com
WIDGET_NAME="ouconstruct.com contact form"
# Comma-separated, e.g. dave@ouconstruct.com,office@ouconstruct.com
RECIPIENTS=${1:-$(sed -n 's/^CONTACT_TO = "\(.*\)"/\1/p' wrangler.toml)}
API=https://api.cloudflare.com/client/v4

cf() { # cf METHOD PATH [JSON]
  local out
  out=$(curl -sS -X "$1" "$API$2" -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    -H 'Content-Type: application/json' ${3:+--data "$3"})
  if ! python -c 'import sys,json; sys.exit(0 if json.load(sys.stdin).get("success") else 1)' <<<"$out"; then
    echo "Cloudflare API error on $1 $2: $out" >&2
    return 1
  fi
  printf '%s' "$out"
}
jq_py() { python -c "import sys,json; d=json.load(sys.stdin); $1"; }

ZONE_ID=$(cf GET "/zones?name=$ZONE_NAME" | jq_py 'print(d["result"][0]["id"])')
ACCOUNT_ID=$(cf GET "/zones/$ZONE_ID" | jq_py 'print(d["result"]["account"]["id"])')
echo "zone $ZONE_NAME = $ZONE_ID, account = $ACCOUNT_ID"

echo "== 1. Email Sending subdomain $SUBDOMAIN"
SUB_ID=$(cf GET "/zones/$ZONE_ID/email/sending/subdomains" |
  jq_py "print(next((s.get('tag') or s.get('id') for s in d['result'] if s['name']=='$SUBDOMAIN'), ''))")
if [ -z "$SUB_ID" ]; then
  SUB_ID=$(cf POST "/zones/$ZONE_ID/email/sending/subdomains" "{\"name\":\"$SUBDOMAIN\"}" |
    jq_py "r=d['result']; print(r.get('tag') or r.get('id'))")
  echo "created ($SUB_ID)"
else
  echo "already there ($SUB_ID)"
fi
cf POST "/zones/$ZONE_ID/email/sending/subdomains/$SUB_ID/dns" >/dev/null || true
cf GET "/zones/$ZONE_ID/email/sending/subdomains/$SUB_ID/dns" |
  jq_py "[print(' ', r.get('type'), r.get('name'), (r.get('content') or '')[:60]) for r in (d['result'] if isinstance(d['result'], list) else d['result'].get('records', []))]"

echo "== 2. Destination addresses $RECIPIENTS"
for RECIPIENT in ${RECIPIENTS//,/ }; do
  VERIFIED=$(cf GET "/accounts/$ACCOUNT_ID/email/routing/addresses?per_page=50" |
    jq_py "a=[x for x in d['result'] if x['email'].lower()=='$RECIPIENT'.lower()]; print('none' if not a else (a[0].get('verified') or 'pending'))")
  if [ "$VERIFIED" = none ]; then
    cf POST "/accounts/$ACCOUNT_ID/email/routing/addresses" "{\"email\":\"$RECIPIENT\"}" >/dev/null
    echo "added $RECIPIENT (an address outside this account's zones gets a Cloudflare email; click its link once)"
  elif [ "$VERIFIED" = pending ]; then
    echo "waiting for $RECIPIENT to click Cloudflare's verification link"
  else
    echo "$RECIPIENT verified $VERIFIED"
  fi
done

echo "== 3. Turnstile widget"
WIDGET=$(cf GET "/accounts/$ACCOUNT_ID/challenges/widgets?per_page=50" |
  jq_py "print(next((w['sitekey'] for w in d['result'] if w['name']=='$WIDGET_NAME'), ''))")
if [ -z "$WIDGET" ]; then
  WIDGET=$(cf POST "/accounts/$ACCOUNT_ID/challenges/widgets" \
    "{\"name\":\"$WIDGET_NAME\",\"mode\":\"managed\",\"domains\":[\"ouconstruct.com\",\"www.ouconstruct.com\"]}" |
    jq_py 'print(d["result"]["sitekey"])')
  echo "created"
fi
SECRET=$(cf GET "/accounts/$ACCOUNT_ID/challenges/widgets/$WIDGET" | jq_py 'print(d["result"]["secret"])')
echo "site key: $WIDGET"

echo "== 4. Worker"
sed -i "s/^account_id = .*/account_id = \"$ACCOUNT_ID\"/" wrangler.toml
ALLOWED=$(python -c 'import sys; print(", ".join("\"%s\"" % a for a in sys.argv[1].split(",")))' "$RECIPIENTS")
sed -i "s/^CONTACT_TO = .*/CONTACT_TO = \"$RECIPIENTS\"/; s/^allowed_destination_addresses = .*/allowed_destination_addresses = [$ALLOWED]/" wrangler.toml
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID=$ACCOUNT_ID
npx wrangler deploy
printf '%s' "$SECRET" | npx wrangler secret put TURNSTILE_SECRET
echo "done. Site key for src/config/index.ts: $WIDGET"
