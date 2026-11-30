#!/usr/bin/env node
/**
 * scripts/website-cms-admin.js
 *
 * Operator commands for the dashboard website CMS. Never exposed over HTTP.
 * Uses the same settings as the server: DB_* plus WEBSITE_CMS_PUBLICATION_DIR and
 * WEBSITE_CMS_CATALOG_DIR (see services/websiteCms/compose.js).
 *
 * Usage:
 *   node scripts/website-cms-admin.js export-catalog <websiteRepo> <outDir>
 *       Export the website-owned hero/content catalogs into a bundle directory.
 *   node scripts/website-cms-admin.js initialize
 *       Seed editorial history from the active publication (once; identical rerun is a no-op).
 *   node scripts/website-cms-admin.js show-editors
 *       List who may use the editor: the active dashboard admins (owner ruling 2026-11-30).
 *       There are no per-user grants: a dashboard admin is an editor and a publisher.
 *
 * Exit codes: 0 ok, 1 failed, 2 usage error.
 */
const { createRequire } = require('node:module');
const { isAbsolute, join } = require('node:path');
const { createWebsiteCmsAdapters } = require('../services/websiteCms/compose');
const { writeCatalogBundle } = require('../services/websiteCms/catalogBundle');

function usage(message) {
  if (message) console.error(message);
  console.error('Usage: website-cms-admin.js export-catalog <websiteRepo> <outDir> | initialize | show-editors');
  process.exit(2);
}

async function exportCatalog(websiteRepo, outDir) {
  if (!websiteRepo || !outDir || !isAbsolute(websiteRepo) || !isAbsolute(outDir)) usage('export-catalog needs absolute <websiteRepo> and <outDir>');
  const websiteRequire = createRequire(join(websiteRepo, 'package.json'));
  const { createHeroLibraryCatalog } = websiteRequire('./scripts/lib/hero-library-catalog.cjs');
  const { createContentCatalog } = websiteRequire('./scripts/lib/content-catalog.cjs');
  const result = await writeCatalogBundle(outDir, { heroCatalog: await createHeroLibraryCatalog(), contentCatalog: await createContentCatalog() });
  console.log(`Catalog bundle written: ${result.directory} (${result.heroEntries} heroes, ${result.pages} pages, ${result.assets} assets)`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'export-catalog') return exportCatalog(...args);
  if (!['initialize', 'show-editors'].includes(command)) usage();

  const { pool, repository, publicationStore } = await createWebsiteCmsAdapters();
  try {
    if (command === 'initialize') {
      const { snapshot } = await publicationStore.readCurrent();
      await repository.initialize({ snapshot });
      console.log(`Editorial history initialized from publication ${snapshot.publicationId}`);
    } else if (command === 'show-editors') {
      const [rows] = await pool.query("SELECT id, email, is_active FROM users WHERE LOWER(role)='admin' ORDER BY id");
      for (const row of rows) console.log(`${row.id}\t${row.email}\tactive=${row.is_active}`);
      if (!rows.length) console.log('(no dashboard admins)');
    }
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.code && error.code !== error.message ? `${error.code}: ${error.message}` : error.message);
  process.exit(1);
});
