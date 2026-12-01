# dashboard.msfgco.com: CLAUDE.md

Staff dashboard. Static HTML/JS front end plus a Node/Express backend and MySQL. It is the sixth repo
coordinated from `~/msfg-home` (see `~/msfg-home/CLAUDE.md`). Staff also use it to edit and publish the
public website's content (the "Website" tab, `website-cms.html`).

Local path: `~/MSFG/WebProjects/dashboard.msfgco.com` (`~/MSFG/dashboard.msfgco.com` is the same repo).

## Layout

- Front end: root `*.html`, `js/`, `css/`, `vendor/`, `assets/`. No bundler. `node build.js` content-hashes
  `js/` and `css/` into `dist/` (git-ignored) and rewrites the HTML.
- Backend: `backend/` (Express, MySQL through `mysql2`, Cognito JWT auth). Entry `backend/server.js`.
- Migrations: `backend/db/migrations/NNN_name.sql`, numbered. **`startServer` applies every pending
  migration on each boot**, so the first restart with a new migration changes the production database.
- Website editor ("website CMS"): `backend/routes/websiteCms/`, `backend/services/websiteCms/`,
  `js/website-cms/`, `website-cms.html`, `css/website-cms.css`, migrations 097 to 099.
- Public website contract: `backend/contracts/website/v1/` (vendored copy of the website's `contracts/v1`).

## Build and test

Run from `backend/` unless noted. One heavy run at a time on this machine (home rule 6).

- Install: `npm ci`.
- Lint: `npm run lint`.
- Unit tests: `npm test` (vitest, `tests/**/*.test.js`; integration tests are excluded).
- Front-end build: `node build.js` from the repo root.
- Local CI: `scripts/ci-local.sh --post` (see below).
- Not in `npm test`, run by hand when you change the editor:
  - `tests/integration/websiteCmsMysql.integration.cjs` needs a disposable empty MySQL schema
    (`MYSQL_CMS_TEST_PORT`, `MYSQL_CMS_TEST_USER`, `MYSQL_CMS_TEST_PASSWORD`).
  - `tests/frontend/websiteCmsContent.browser.cjs` needs the website's Playwright
    (`WEBSITE_TEST_DEPENDENCIES=<website checkout>`).
- Known baseline (handoff of 2026-11-25, not re-checked): 5 tests fail on the original code
  (`calendarSyncUi`, `plaudSync`). Fix or list them before relying on a green run.

## Rules

1. **Plan first**, in `docs/plans/` of home for cross-repo work, here for one-repo work.
2. **Worktree off `origin/main`.** Never switch branches in the shared main checkout. No bare `git stash`.
3. **Local CI, not GitHub Actions** (not paid for). `scripts/ci-local.sh --post` posts a `ci-local` commit
   status. A docs-only diff (`docs/`, a root `.md`, `LICENSE`, `.gitignore`) passes without a run. Merge
   only on a green `ci-local` for the exact head.
4. **Ask the owner before every push, merge and deploy** in this repo. Home's standing approvals (rule 8)
   do not cover it yet.
5. **Deploy is production.** `./deploy.sh` syncs the front end to S3 `dashboard.msfgco.com` and invalidates
   CloudFront; `./deploy.sh --backend-only` does `git pull origin main` on the EC2 box (`msfg-backend`
   under pm2) and restarts it. It passes no `--profile` and goes straight to production: never run it
   without the owner's approval and a release plan. The staging dashboard uses the production backend.
6. **Before any backend restart that adds a migration:** take an RDS snapshot of `msfg-mortgage-db`
   and wait until it is `available`. Record the rollback point first.
7. **No secrets in the repo.** `.env`, keys and `*.pem` stay out of git. Never print `.env` values.
8. **AWS:** every AWS CLI command passes `--profile`. Ask before any change to a resource.

## Website editor rules

- **Who may use it:** dashboard admins only (owner ruling 2026-11-30: "the admins get the editors"). Every
  CMS route requires `requireAdmin`, and the repository derives edit and publish rights from active users
  whose role is `admin` (`services/websiteCms/mysql.js`, `grantsFor`). There are no per-user grants.
  `WEBSITE_CMS_ENABLED=1` is only the deploy switch that mounts the routes; leave it off until the release.
- **The editor never deletes a publication.** A rollback makes an earlier release current through a new,
  higher generation of the pointer and records who and when.
- **Application provider** (`site.applicationProvider`: `own` or `blink`) and each officer's `blinkUrl`
  (https only) are published settings. Publishing the Blink provider is refused, naming the officers, while
  any officer has no address. The officer's slug is read-only and must equal the officer's link name in the
  Suite. No rates editor: no website page shows rates.
- **Contract version is shared with the website** (`contractVersion` in `contract-version.json`). Change
  `contracts/v1` in the website repo first, copy the files byte for byte to
  `backend/contracts/website/v1`, then run the website's `node scripts/check-contracts.mjs <this checkout>`.
- Publications live in the bucket named by `WEBSITE_CMS_PUBLICATION_BUCKET`. Setting names and the
  deployment steps are in `backend/services/websiteCms/DEPLOYMENT.md`.
