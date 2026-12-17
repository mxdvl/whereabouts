# Runbook

## How crawlers reach the site

Measured 17 December: about 170,000 requests a day, 99.9% from OpenAI's GPTBot (two IPs, a steady 2 requests per second)
walking the 1,586,404 individual postcode pages, the one thing the Worker still renders (1.59 million files cannot be
pre-built). The dataset behind them is public: the npm package `@mxdvl/whereabouts` (data included), GitHub
`mxdvl/whereabouts`, OGL v3.

What guides crawlers now:

- **URL**: postcode pages are `/postcode/<code>` (`/postcode/e9-5ln`); area, district and sector pages stay under `/postal/`. A robots.txt rule cannot say "a path ending in two letters", so the URL carries the distinction.
- **`/robots.txt`** (source: `pipeline/static/robots.txt`, copied into `dist/site`): `Disallow: /postcode/` for everyone. Cloudflare's managed robots.txt (content signals) is prepended to ours at the edge. GPTBot honours robots.txt; OpenAI says changes take about 24 hours to be picked up.
- **`X-Robots-Tag: noindex`** on every postcode response (Worker), so a search engine that reaches one does not index a thin page.
- **`/sitemap.xml`** and `/sitemap-N.xml` (at most 10,000 URLs each): every pre-built page, built by `mise run site`.
- **`/llms.txt`**, **`/data`** and `Dataset` JSON-LD on `/` and `/data`: where the whole dataset is (npm, GitHub, jsDelivr), the licence, how to rebuild it (`mise run data`), and "do not crawl `/postcode/` one by one". `llms.txt` is a proposal aimed at inference-time agents, not a promise from training crawlers. Every response also sends `Link: </llms.txt>; rel="describedby"`.
- The site must stay under 20,000 files: `pipeline/discovery.ts` (`checkFileLimit`) fails the build above that. The new files are `robots.txt`, `llms.txt`, `data/index.html`, `sitemap.xml` and 2 `sitemap-N.xml`.

## Reading the Cloudflare analytics

GraphQL Analytics API (`https://api.cloudflare.com/client/v4/graphql`), zone for the site's traffic:

```graphql
# Requests by user agent and path, last 24 hours: who crawls what
query ($zone: String!, $since: Time!) {
  viewer { zones(filter: { zoneTag: $zone }) {
    httpRequestsAdaptiveGroups(limit: 20, filter: { datetime_geq: $since }, orderBy: [count_DESC]) {
      count
      dimensions { userAgent clientRequestPath }
    }
  } }
}
```

Group by `userAgent` alone for the share per bot, and by `clientRequestPath` for the share per section (`/postcode/`, `/postal/`, `/administrative/`).

Worker invocations and CPU (account level):

```graphql
query ($account: String!, $since: Time!) {
  viewer { accounts(filter: { accountTag: $account }) {
    workersInvocationsAdaptive(limit: 100, filter: { scriptName: "whereabouts", datetime_geq: $since }) {
      sum { requests errors }
      quantiles { cpuTimeP50 cpuTimeP99 }
      dimensions { status datetimeHour }
    }
  } }
}
```

Per request, the Workers log has `cpuTimeMs` (observability is on). The Worker's budget is 10 ms of CPU per request.

## The `/postcode/` rule and the planned WAF rule

robots.txt asks; a WAF rule enforces. After a deploy, once robots.txt has had its 24 hours, the human or main thread adds a custom rule (action Block, or Managed Challenge):

```
http.user_agent contains "GPTBot" and starts_with(http.request.uri.path, "/postcode/")
```

Not added from this repository: no Cloudflare API call is made by the agents. Check the effect with the first query above: requests to `/postcode/` from GPTBot should fall to the rule's count.
