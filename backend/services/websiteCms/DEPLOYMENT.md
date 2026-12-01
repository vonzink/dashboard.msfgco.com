# Website CMS: production requirements and deployment

Status (2026-11-24): the complete flow passes locally against MySQL 8.0 with synthetic
data. **Production is not ready.** Items marked BLOCKER must be resolved first.

## How it is wired

- `server.js` creates the CMS only when `WEBSITE_CMS_ENABLED=1`
  (`services/websiteCms/compose.js`). Otherwise `/api/website-cms` is not mounted and
  the dashboard Website tab stays hidden.
- Authentication: existing dashboard chain (`middleware/auth` Cognito JWT → dashboard
  user lookup → `requireDbUser` → `requireActiveDbUser`).
- Authorization: dashboard admins only (owner ruling 2026-11-30, "the admins get the editors"). Routes require
  `requireAdmin`; the repository grants edit and publish to active users whose role is `admin`. There are
  no per-user grants; `website_cms_grants` (migration 097) is unused.
- Storage: MySQL tables from migrations 097–099 on the dashboard database, through a
  dedicated pool (`DB_*` settings, `WEBSITE_CMS_DB_POOL_LIMIT`, default 4).
- Publication: directory store at `WEBSITE_CMS_PUBLICATION_DIR` (manifests, assets,
  `current.json` pointer). The public website reads the same directory
  (`MSFG_PUBLICATION_SOURCE_DIR`) and adopts a new release on its next poll (~30 s).
- Catalogs: website-owned hero/content catalogs, exported to
  `WEBSITE_CMS_CATALOG_DIR` with `website-cms-admin.js export-catalog`.
- Editor media and "open published" links use `CONFIG.website.origin` (`js/config.js`).

## Status (2026-11-30)

The editor, the S3 publication store, the publication history with rollback, the application provider
and the per-officer Blink address are built. Nothing here is deployed. Each deployment step needs the
owner's approval at that time (rule 4 of `CLAUDE.md`).

## Before the deploy

1. **Storage.** Use the S3 store (`WEBSITE_CMS_PUBLICATION_STORE=s3`). The staging bucket is
   `msfg-website-publications-staging`. Its first release comes from the website's
   `scripts/build-staging-release.mjs`; the website already reads it.
2. **IAM.** The backend role needs read and write on that bucket only: `s3:GetObject`, `s3:PutObject`
   on `arn:aws:s3:::<BUCKET>/*` and `s3:ListBucket`, `s3:GetBucketLocation` on `arn:aws:s3:::<BUCKET>`.
   No delete. Needs the owner's approval.
3. **Startup runs migrations.** The first backend restart with this code creates the 097 to 099 tables in
   production. Take an RDS snapshot of `msfg-mortgage-db` first and wait until it is `available`.
4. **Who may use it.** Dashboard admins only; there is nothing to grant. `show-editors` lists them.
5. **Draft preview on the website** is not built. The editor previews exact saved revisions privately.
6. **Capacity.** The repository loads the full editorial history per transaction (see `MYSQL.md`).
7. **Catalog updates.** Re-export the catalog bundle whenever the website hero or content catalog
   changes, then restart the backend. Startup adds missing catalog IDs and never overwrites saved revisions.
8. **Contract.** The shared version is `contractVersion` in `contracts/website/v1/contract-version.json`
   (1.2.0). It must match the website's `contracts/v1` byte for byte.

## Deployment steps

1. Snapshot the dashboard RDS database.
2. Export the catalog bundle from the website release being deployed:
   `node scripts/website-cms-admin.js export-catalog <WEBSITE_REPO> <CATALOG_DIR>` and copy the
   directory to the backend server.
3. Set the backend environment (server `.env`, not committed): `WEBSITE_CMS_ENABLED=1`,
   `WEBSITE_CMS_PUBLICATION_STORE=s3`, `WEBSITE_CMS_PUBLICATION_BUCKET=<BUCKET>`,
   `WEBSITE_CMS_PUBLICATION_REGION=us-east-1`, `WEBSITE_CMS_CATALOG_DIR=<DIR>`. Existing `DB_*` settings
   are reused. Optional: `WEBSITE_CMS_DB_POOL_LIMIT`, `WEBSITE_CMS_LOCK_TIMEOUT_SECONDS`.
4. Deploy the backend (`./deploy.sh --backend-only`, after the merge to `main`). The restart applies
   migrations 097 to 099. Until `initialize` runs the CMS answers 503; the rest of the dashboard works.
5. On the backend server, from `backend/`, with the server environment loaded:
   `node scripts/website-cms-admin.js initialize`, then `node scripts/website-cms-admin.js show-editors`.
6. Restart the backend (`pm2 restart msfg-backend`) and confirm the log shows "Website CMS ready".
7. Deploy the front end (`./deploy.sh`).
8. Verify with an admin account: Website tab visible, draft save, preview, publish, website update,
   history list, rollback. Verify a non-admin sees no tab and gets 403 on every route.

To disable: set `WEBSITE_CMS_ENABLED=0` (or remove it) and restart. The tables, history and releases
stay; the public website keeps serving its current release.
