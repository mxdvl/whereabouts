#!/usr/bin/env bash
# Request a sample of every kind of URL and summarise the status codes: the check to run after a deploy or on a
# Preview, and the way to find Error 1102 or 503 (outcome `exceededCpu` in the Workers log; docs/RUNBOOK.md).
#
#   scripts/crawl.sh https://whereabouts.mxdvl.com
#   scripts/crawl.sh http://127.0.0.1:8799
#
# Prints `ok/404=<n> bad=<n>` and each bad URL with its status. 200 and 404 are answers (an unknown code is a 404 page
# by design); anything else (302 is only expected from /search with one result, so it counts as ok too) is bad.
# Exits 1 when any URL is bad. Needs only curl.
set -uo pipefail

base="${1:?usage: scripts/crawl.sh <base url>, for example https://whereabouts.mxdvl.com}"
base="${base%/}"

# Pages are static assets (pre-built); the .json of each, postcode pages and /search are the Worker's.
pages=(
  / /index.txt /administrative /postal
  # nations, regions, authorities (England, a unitary, the City, Wales), wards (England, new in 2026, Wales)
  /administrative/E92000001 /administrative/W92000004 /administrative/E12000007 /administrative/E12000008
  /administrative/E09000012 /administrative/E07000200 /administrative/E06000060 /administrative/W06000015
  /administrative/E05009374 /administrative/E05015927 /administrative/E05015000 /administrative/W05001274
  # postcode areas, districts, sectors, postcodes
  /postal/hp /postal/e /postal/ld /postal/hp11 /postal/e9 /postal/hp11-1 /postal/e9-5 /postal/e9-5ln /postal/hp11-1aa /postal/e15-2gw
  # search: a name, a code, a Welsh name, nothing found
  "/search?q=hackney" "/search?q=E9" "/search?q=Caerdydd" "/search?q=zzzz"
  # not found, on purpose
  /administrative/E05999999 /postal/zz /nowhere
)

ok=0
bad=0
badlist=()
check() {
  local url="$1" code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$base$url")"
  case "$code" in
    200 | 302 | 404) ok=$((ok + 1)) ;;
    *) bad=$((bad + 1)); badlist+=("$code:$url") ;;
  esac
}

for page in "${pages[@]}"; do
  check "$page"
  # JSON is the same path with .json before any query; "/" is /index.json
  case "$page" in
    /index.txt) ;;
    /) check /index.json ;;
    *\?*) check "${page/\?/.json?}" ;;
    *) check "$page.json" ;;
  esac
done

# /mcp answers a POST of JSON-RPC (an unauthenticated tools/list) and an OPTIONS preflight
mcp="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$base/mcp" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')"
preflight="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X OPTIONS "$base/mcp")"
for pair in "$mcp:POST /mcp" "$preflight:OPTIONS /mcp"; do
  case "${pair%%:*}" in
    200 | 204) ok=$((ok + 1)) ;;
    *) bad=$((bad + 1)); badlist+=("$pair") ;;
  esac
done

echo "ok/404=$ok bad=$bad ${badlist[*]:-}"
[ "$bad" -eq 0 ]
