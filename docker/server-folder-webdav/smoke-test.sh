#!/usr/bin/env bash
# Checks a running docker-compose.server-sync.yaml stack through the app's
# /webdav/ proxy, the way the browser reaches it.
#
#   WEBDAV_PASSWORD=... docker compose -f docker-compose.server-sync.yaml up -d --build --wait
#   WEBDAV_PASSWORD=... docker/server-folder-webdav/smoke-test.sh
set -euo pipefail

APP_URL="${APP_URL:-http://localhost:8080}"
USER_NAME="${WEBDAV_USERNAME:-sp}"
PASSWORD="${WEBDAV_PASSWORD:?Set WEBDAV_PASSWORD}"
DATA_DIR="${DATA_DIR:-./sp-sync-data}"
FILE="smoke-test-$$.json"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
pass() { echo "ok - $*"; }

# Prints the HTTP status; extra curl args are passed through.
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
dav() { curl -s -u "$USER_NAME:$PASSWORD" "$@"; }

for _ in $(seq 1 30); do
  [ "$(status "$APP_URL/")" = 200 ] && break
  sleep 2
done
[ "$(status "$APP_URL/")" = 200 ] || fail "app did not answer on $APP_URL"
pass "app serves the web build"

override="$(curl -sf "$APP_URL/assets/sync-config-default-override.json")" ||
  fail "no sync-config-default-override.json"
[ "$(jq -r '.webDav.baseUrl' <<<"$override")" = /webdav/ ] ||
  fail "baseUrl not prefilled with /webdav/: $override"
[ "$(jq -r '.webDav.userName' <<<"$override")" = "$USER_NAME" ] ||
  fail "userName not prefilled: $override"
[ "$(jq -r '.syncProvider' <<<"$override")" = WebDAV ] ||
  fail "syncProvider not WebDAV: $override"
pass "sync settings are prefilled for the same-origin proxy"

[ "$(status "$APP_URL/webdav/")" = 401 ] || fail "WebDAV answered without a login"
[ "$(status -u "$USER_NAME:wrong-$PASSWORD" "$APP_URL/webdav/")" = 401 ] ||
  fail "WebDAV accepted a wrong password"
[ "$(dav -o /dev/null -w '%{http_code}' "$APP_URL/webdav/")" = 200 ] ||
  fail "connection check (GET /webdav/) did not return 200"
pass "WebDAV requires the login"

echo '{"v":1}' >"$TMP/v1.json"
code="$(dav -o /dev/null -w '%{http_code}' -T "$TMP/v1.json" "$APP_URL/webdav/$FILE")"
[ "$code" = 201 ] || fail "PUT new file returned $code"
[ "$(cat "$DATA_DIR/$FILE")" = '{"v":1}' ] || fail "file not written to $DATA_DIR"
pass "a write lands in the server folder"

etag="$(dav -D - -o /dev/null "$APP_URL/webdav/$FILE" | tr -d '\r' |
  awk 'tolower($1) == "etag:" { print $2 }')"
[ -n "$etag" ] || fail "GET returned no ETag"
case "$etag" in W/*) fail "ETag is weak ($etag); the app sends no If-Match for it" ;; esac
pass "GET returns a strong ETag"

# Two devices: the one with a stale ETag must be rejected, not overwrite.
echo '{"v":2}' >"$TMP/v2.json"
code="$(dav -o /dev/null -w '%{http_code}' -T "$TMP/v2.json" \
  -H 'If-Match: "stale-etag"' "$APP_URL/webdav/$FILE")"
[ "$code" = 412 ] || fail "PUT with a stale If-Match returned $code, expected 412"
[ "$(cat "$DATA_DIR/$FILE")" = '{"v":1}' ] || fail "a rejected PUT changed the file"
code="$(dav -o /dev/null -w '%{http_code}' -T "$TMP/v2.json" \
  -H "If-Match: $etag" "$APP_URL/webdav/$FILE")"
[ "$code" = 204 ] || fail "PUT with the current If-Match returned $code"
[ "$(cat "$DATA_DIR/$FILE")" = '{"v":2}' ] || fail "the accepted PUT did not land"
pass "a stale If-Match is rejected and the current one accepted"

# nginx's default 1 MB body limit would reject this.
head -c 5000000 /dev/zero | tr '\0' 'a' >"$TMP/big.json"
code="$(dav -o /dev/null -w '%{http_code}' -T "$TMP/big.json" "$APP_URL/webdav/big-$FILE")"
[ "$code" = 201 ] || fail "5 MB PUT returned $code"
pass "a 5 MB sync file goes through the proxy"

dav -o /dev/null -X DELETE "$APP_URL/webdav/$FILE"
dav -o /dev/null -X DELETE "$APP_URL/webdav/big-$FILE"
echo "All server-folder sync checks passed."
