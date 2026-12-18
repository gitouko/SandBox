# Publishing SandBox: hosting, releases, maintenance and rollback

For the owner. SandBox is a static site on **Cloudflare Pages (Free)**, built from this repository.
Media never reaches the host: the site only serves SandBox's own files. Nothing here costs money,
needs a domain, or gives anyone but you control of what is public.

## How it fits together

| Piece | What it does |
|---|---|
| `release` branch | What the public production address serves. Only the **Release Control** workflow moves it (or you, by hand). |
| `preview` branch | A private preview of a candidate, at `preview.<project>.pages.dev`, behind Cloudflare Access. |
| `main` and every other branch | Never deployed. Pushing to `main` changes nothing public. |
| `functions/_middleware.js` | Runs only for `/editor` and `/api/status`: maintenance mode (HTTP 503) and the editor page's headers. |
| KV namespace `SANDBOX_CONTROL`, key `mode` | `live` or `maintenance`; changing it takes effect within about a minute, no new deployment. |
| `site-YYYYMMDD-HHMMSS-<sha>` tags | One per go-live: the exact commit of every release, kept in Git whatever Cloudflare deletes. |
| Workflow artifacts | The verified build of each operation (`sandbox-site-<sha>`), kept 90 days. |

Addresses: the homepage is `/`, the editor `/editor/`, help `/help/`. A browser keeps SandBox's
settings and autosaves per address (origin): the production address keeps them across releases;
a preview address, or a different domain later, starts empty (use Settings › Storage & Recovery ›
Back up, and `.sbx` files, to move).

## One-time setup

Do these in your own accounts; never paste a password or token into a chat.

### 1. GitHub (repository settings)

1. **Settings › Environments › New environment `production`.** Required reviewers: yourself.
   Deployment branches and tags: *Selected branches and tags*, add `main`. (Create `preview` the same
   way if you want previews to need your approval too.)
2. **Settings › Rules › Rulesets › New branch ruleset** for `release` and `preview`: restrict updates
   and deletions, add *GitHub Actions* to the bypass list. Only the workflow (and you) can then move them.
3. **Settings › Secrets and variables › Actions › Variables:**
   - `SANDBOX_SITE_URL`: the production address with `https://` and a final `/`
     (for example `https://sandbox-editor.pages.dev/`), once you know it.
   - Optional, for maintenance from GitHub: `CLOUDFLARE_ACCOUNT_ID` and `SANDBOX_KV_NAMESPACE_ID`.
4. Optional, same place, **Secrets** of the `production` environment: `CLOUDFLARE_KV_TOKEN`, a
   Cloudflare API token with only *Account › Workers KV Storage › Edit* for your account. Without it,
   switch maintenance in the Cloudflare dashboard instead.
5. **Actions › General:** keep "Allow GitHub Actions to create and approve pull requests" off.
   The two workflows use only GitHub's own `actions/checkout`, `actions/setup-node` and
   `actions/upload-artifact`.

### 2. Cloudflare Pages

1. **Workers & Pages › Create › Pages › Connect to Git**, choose `gitouko/SandBox`.
   The project name becomes the free address `<name>.pages.dev` (choose it carefully: it is the
   address people bookmark and the browser's storage is tied to).
2. Build settings: framework preset *None*; build command `npm run build`; output directory `dist`;
   root directory empty. (The build image installs the locked dependencies with `npm clean-install`
   before the build command, and picks Node from `NODE_VERSION`, `.node-version` or `engines`.)
3. **Environment variables**: *Production*: `NODE_VERSION` = `22.18.0`, `SANDBOX_DEPLOY` =
   `production`, `SANDBOX_SITE_URL` = the address from step 1 (with the final `/`).
   *Preview*: `NODE_VERSION` = `22.18.0`, `SANDBOX_DEPLOY` = `preview`.
4. **Settings › Build › Branch control**: production branch `release`; automatic production
   deployments on; preview branches *Custom*, include `preview` only.
5. **Settings › General › Access policy**: enable it, so only your Cloudflare account can open
   preview addresses. (Previews also carry `X-Robots-Tag: noindex`; that is not access control.)
6. **Maintenance switch**: **Workers & Pages › KV › Create namespace** `sandbox-control`, add key
   `mode` with value `live`. Then the Pages project's **Settings › Bindings › Add › KV namespace**:
   variable name `SANDBOX_CONTROL`, namespace `sandbox-control`, for Production (and Preview if you
   want to test it there). Bindings apply from the next deployment: redeploy once after adding it.
7. Optional: `SANDBOX_RETRY_AFTER` (seconds, default 3600) and `SANDBOX_MAINTENANCE_MESSAGE` (a
   sentence shown on the maintenance page) as Production variables.

The first push to `release` (below) creates the first production deployment. Until then the
address serves nothing.

## Operations (GitHub › Actions › Release Control › Run workflow)

Every operation checks out the exact commit, requires it to be on `main`, runs the unit tests,
builds as production and audits the result (`tools/site/audit-dist.mjs`: required files present;
no media, projects, history bundles, credentials or personal paths; Cloudflare's size limits;
version file naming the commit). Operations that change something public wait for your approval
in the `production` environment and need the operation's name typed again in *confirm*.

| You want to | Operation | Input |
|---|---|---|
| Check a candidate without publishing | `verify` | full commit SHA |
| Look at it privately on the real host | `preview` | full commit SHA; then open `https://preview.<project>.pages.dev/` |
| Make it public | `go-live` | the same SHA you previewed |
| Go back to an earlier release | `rollback` | its `site-…` tag (Code › Tags) |
| Pause the hosted editor | `maintenance-on` | none (needs the KV token setup) |
| Resume it | `maintenance-off` | none |

Run one operation at a time and wait for it: GitHub keeps one queued run per group, so a third run
started while one is running replaces the second, which never starts.

Updates need no downtime: preview the candidate while production keeps running, then go live.
Cloudflare switches deployments atomically. Open editor tabs keep running the version they loaded;
the next time someone's tab checks (at most hourly), it offers a reload after they save. Files that
such a tab has not loaded yet (the pitch shifter's worker) are gone from the new deployment: pitched
audio in an old tab can then fail until it is reloaded, and the missing-page response says so.

### Rollback

- **Fastest:** Cloudflare dashboard › your project › Deployments › the earlier production
  deployment › ⋯ › *Rollback to this deployment*. Instant; possible for production deployments of
  the last 30 days (and the 100 most recent).
- **Whenever Cloudflare's copy is gone:** Release Control › `rollback` with the release's `site-…` tag: `release` is
  pointed at that commit and Cloudflare rebuilds it (a few minutes). The tags and the reproducible
  build (`package-lock.json`) do not depend on Cloudflare keeping old deployments.

### Maintenance

- **Dashboard:** Workers & Pages › KV › `sandbox-control` › `mode` → `maintenance` (or `live`).
  Takes effect within about a minute.
- **Workflow:** `maintenance-on` / `maintenance-off` (sets the same key through Cloudflare's API and
  then reports what `/editor/` and `/api/status` answer).
- While on: `/editor/` answers **503** with `Retry-After` and an explanation, uncached; the homepage,
  help and `robots.txt` stay as they are (no `noindex`). `/api/status` says `{"editor":"maintenance"}`.
- What it cannot do: stop tabs that are already open, or copies of SandBox people built themselves
  from the source. It never deletes anyone's work: projects, autosaves and settings stay in their
  browsers and on their computers.
- If the KV binding is missing, the Function falls back to the `SANDBOX_MODE` environment variable
  (needs a new deployment to change). If KV cannot be read, the editor is served (maintenance is an
  announcement, not access control).

## Google Search Console (after the first go-live)

1. search.google.com/search-console › Add property › **URL prefix** › the production address
   exactly (`https://<project>.pages.dev/`).
2. Verification: choose **HTML file**. Put the file Google gives you into `public/` (it is copied to
   the site's root), commit it to `main`, and `go-live` that commit. Then press Verify.
   (Or the HTML tag method: add the tag to `index.html`'s head.)
3. Sitemaps › add `sitemap.xml`. URL inspection › the homepage › Request indexing.
4. Indexing and ranking are Google's decisions and take days or weeks; nothing here guarantees them.
   Bing Webmaster Tools can import the property from Search Console if you want it.

## After each go-live, check

- `https://<address>/` and `/help/` open; `/editor/` opens the editor; `/version.json` names the
  commit you approved; `curl -I https://<address>/editor/` shows 200 and the
  `Content-Security-Policy` header; `/robots.txt` allows crawling and names the sitemap.
- A preview address answers with `X-Robots-Tag: noindex` and asks for your Cloudflare login.
- Release Control's job summary lists the tag to use for a later rollback.

## Limits of the free plan (checked December 2026)

500 builds a month, one at a time, 20 minutes each; 20,000 files and 25 MiB per file per site (the
build is about 25 files and 10 MiB); static requests free and unlimited; Functions (only `/editor`
and `/api/status` here) count against 100,000 requests a day. Cloudflare's documentation does not
say what happens to Functions past that limit; at alpha traffic it is far away, and turning the
Function off (deleting `functions/`) leaves the site fully static, without maintenance mode.
