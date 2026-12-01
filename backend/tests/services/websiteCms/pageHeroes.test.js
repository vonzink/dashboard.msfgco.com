import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { createWebsiteCmsService } = require('../../../services/websiteCms/service');
const { createLocalCmsAdapters } = require('../../../services/websiteCms/local');
const { hash } = require('../../../services/websiteCms/integrity');
const fixture = require('../../../contracts/website/v1/fixtures/published.json');
const actor = { id: 'publisher', is_active: true };
const editor = { id: 'editor', is_active: true };
const roots = [];
afterEach(async () => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))));
// Fixture pages: page-0 home (5 heroes), page-1 division (3), page-5 product (1), page-7 contact (0, may never have any).
// Added here: page-legal (legal, 0 allowed), page-fha (program, 0 now), page-draft (standard, exists only as a catalog draft).
function addPage(snapshot, id, path, template, publish = true) {
  const page = { ...structuredClone(snapshot.pages.find(row => row.id === 'page-7')), id, path, template, heroVariants: [] };
  page.seo = { ...page.seo, canonical: `https://example.com${path}` };
  if (publish) { snapshot.pages.push(page); snapshot.revisions.push({ entity: { kind: 'page', id }, revisionId: `revision-${id}-1` }); }
  return page;
}
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'cms-page-heroes-')); roots.push(root);
  const snapshot = structuredClone(fixture); const assets = {};
  addPage(snapshot, 'page-legal', '/terms', 'legal'); addPage(snapshot, 'page-fha', '/loans/fha', 'program');
  for (const set of snapshot.media) for (const file of set.files) { const bytes = Buffer.from(`synthetic ${file.path}`); assets[file.path] = bytes; file.bytes = bytes.length; file.sha256 = hash(bytes); }
  const manifest = Buffer.from(JSON.stringify(snapshot));
  const seed = { snapshot, manifest, assets, pointer: { generation: 1, publicationId: snapshot.publicationId, manifestKey: `publications/${snapshot.publicationId}/snapshot.json`, sha256: hash(manifest), schemaVersion: 1, activatedAt: new Date().toISOString() } };
  const library = { entries: [{ id: 'lib-hero', content: { name: 'Library hero', category: 'Seasonal', hero: { ...structuredClone(snapshot.pages[0].heroVariants[0]), id: 'lib-hero', active: false, headline: 'Library headline' } } }], media: snapshot.media, assets };
  const adapters = await createLocalCmsAdapters({ editorialDirectory: join(root, 'editorial'), publicationDirectory: join(root, 'published'), seed, grants: { publisher: ['website.edit', 'website.publish'], editor: ['website.edit'], officer: ['website.profile.self'] } });
  const service = createWebsiteCmsService({ ...adapters, heroCatalog: library, contentCatalog: { pages: [addPage(snapshot, 'page-draft', '/about', 'standard', false)], officers: [], media: [], assets: {} } });
  await service.initializeHeroLibrary(); await service.initializeContentCatalog();
  const lib = await service.getHero({ actor, id: 'lib-hero' });
  return { service, adapters, snapshot, libraryRevisionId: lib.latest.revisionId };
}
const page = (service, id) => service.getEntity({ actor, kind: 'page', id });
const slots = detail => detail.latest.content.heroVariants.map(hero => hero.id);
async function add(ctx, id, who = actor, library = true) {
  const detail = await page(ctx.service, id);
  return ctx.service.addHero({ actor: who, id, baseRevisionId: detail.latest.revisionId, ...(library ? { heroId: 'lib-hero', heroRevisionId: ctx.libraryRevisionId } : {}) });
}
async function save(service, id, change) {
  const detail = await page(service, id); const content = structuredClone(detail.latest.content); change(content);
  return service.saveRevision({ actor, entity: { kind: 'page', id }, baseRevisionId: detail.latest.revisionId, content });
}

describe('hero slots on a page (contract 1.3.0)', () => {
  it('lets a plain page save add slots up to 5 and remove all of them on an allowed page', async () => {
    const { service } = await setup();
    for (let n = 0; n < 4; n++) await save(service, 'page-5', content => { content.heroVariants.push({ ...structuredClone(content.heroVariants[0]), id: `hero-${n + 1}` }); });
    expect(slots(await page(service, 'page-5'))).toEqual(['hero-0', 'hero-1', 'hero-2', 'hero-3', 'hero-4']);
    await expect(save(service, 'page-5', content => { content.heroVariants.push({ ...structuredClone(content.heroVariants[0]), id: 'hero-5' }); })).rejects.toMatchObject({ status: 422, code: 'website_content_invalid' });
    await save(service, 'page-5', content => { content.heroVariants = []; });
    expect(slots(await page(service, 'page-5'))).toEqual([]);
  });
  it('lets a division page go from 3 slots to 0 and to 5 (the old fixed 3 is gone)', async () => {
    const ctx = await setup();
    await save(ctx.service, 'page-1', content => { content.heroVariants = []; });
    expect(slots(await page(ctx.service, 'page-1'))).toEqual([]);
    for (let n = 0; n < 5; n++) await add(ctx, 'page-1');
    expect(slots(await page(ctx.service, 'page-1'))).toHaveLength(5);
    await expect(add(ctx, 'page-1')).rejects.toMatchObject({ status: 422, code: 'website_content_invalid' });
  });
  it('keeps 1 to 5 slots on the home page (the old fixed 5 is gone)', async () => {
    const { service } = await setup();
    await save(service, 'page-0', content => { content.heroVariants = content.heroVariants.slice(0, 1); });
    expect(slots(await page(service, 'page-0'))).toEqual(['hero-0']);
    await expect(save(service, 'page-0', content => { content.heroVariants = []; })).rejects.toMatchObject({ status: 422, code: 'website_content_invalid' });
  });
  it('refuses any slot on legal and contact pages, and keeps the topology rule', async () => {
    const ctx = await setup();
    await expect(add(ctx, 'page-legal')).rejects.toMatchObject({ status: 422, code: 'website_content_invalid' });
    await expect(add(ctx, 'page-7')).rejects.toMatchObject({ status: 422, code: 'website_content_invalid' });
    await expect(add(ctx, 'page-7', actor, false)).rejects.toMatchObject({ status: 422, code: 'website_content_invalid' });
    await expect(save(ctx.service, 'page-legal', content => { content.heroVariants.push({ ...structuredClone(ctx.snapshot.pages[0].heroVariants[0]), id: 'hero-0' }); })).rejects.toMatchObject({ status: 422 });
    await expect(save(ctx.service, 'page-5', content => { content.template = 'standard'; })).rejects.toMatchObject({ status: 422, code: 'website_protected_content' });
    await expect(save(ctx.service, 'page-5', content => { content.path = '/other'; })).rejects.toMatchObject({ status: 422, code: 'website_protected_content' });
  });
  it('adds a hero from an exact library revision with a new unique slot id and leaves the other slots alone', async () => {
    const ctx = await setup();
    const before = await page(ctx.service, 'page-1');
    const saved = await add(ctx, 'page-1');
    expect(saved.slotId).toBe('hero-3');
    const after = await page(ctx.service, 'page-1');
    expect(after.latest.revisionId).toBe(saved.revisionId);
    expect(after.latest.content.heroVariants.slice(0, 3)).toEqual(before.latest.content.heroVariants);
    expect(after.latest.content.heroVariants[3]).toMatchObject({ id: 'hero-3', active: true, headline: 'Library headline' });
    expect(after.revisions.at(-1).createdBy).toBe('publisher');
    // A removed number is not used again.
    await save(ctx.service, 'page-1', content => { content.heroVariants = content.heroVariants.filter(hero => hero.id !== 'hero-3'); });
    expect((await add(ctx, 'page-1')).slotId).toBe('hero-3');
    await save(ctx.service, 'page-1', content => { content.heroVariants = content.heroVariants.filter(hero => hero.id !== 'hero-0'); });
    expect(slots(await page(ctx.service, 'page-1'))).toEqual(['hero-1', 'hero-2', 'hero-3']);
    expect((await add(ctx, 'page-1')).slotId).toBe('hero-4');
  });
  it('adds the first hero from the page heading, introduction and permanent picture, and only the first', async () => {
    const ctx = await setup();
    const before = await page(ctx.service, 'page-fha');
    const saved = await add(ctx, 'page-fha', actor, false);
    expect(saved.slotId).toBe('hero-0');
    const hero = (await page(ctx.service, 'page-fha')).latest.content.heroVariants[0];
    expect(hero).toMatchObject({ id: 'hero-0', active: true, headline: before.latest.content.title, description: before.latest.content.description, media: before.latest.content.fallbackImage });
    await expect(add(ctx, 'page-fha', actor, false)).rejects.toMatchObject({ status: 422, code: 'website_hero_source_invalid' });
    await expect(add(ctx, 'page-1', actor, false)).rejects.toMatchObject({ status: 422, code: 'website_hero_source_invalid' });
  });
  it('adds a first hero to a page that exists only as a draft, and publishes it as one selection', async () => {
    const ctx = await setup();
    await add(ctx, 'page-draft', actor, false);
    const latest = (await page(ctx.service, 'page-draft')).latest;
    const pointer = await ctx.adapters.publicationStore.readPointer();
    await ctx.service.publishSelection({ actor, request: { requestId: 'publish-draft-page', basePublicationId: pointer.publicationId, selections: [{ kind: 'page', id: 'page-draft', revisionId: latest.revisionId, action: 'replace' }] } });
    expect((await ctx.adapters.publicationStore.readCurrent()).snapshot.pages.find(row => row.id === 'page-draft').heroVariants).toHaveLength(1);
  });
  it('refuses a stale base revision, an unknown page, an unknown library revision and a bad request', async () => {
    const ctx = await setup();
    const stale = (await page(ctx.service, 'page-1')).latest.revisionId;
    await add(ctx, 'page-1');
    await expect(ctx.service.addHero({ actor, id: 'page-1', baseRevisionId: stale, heroId: 'lib-hero', heroRevisionId: ctx.libraryRevisionId })).rejects.toMatchObject({ status: 409, code: 'website_revision_conflict' });
    const base = (await page(ctx.service, 'page-1')).latest.revisionId;
    await expect(ctx.service.addHero({ actor, id: 'no-such-page', baseRevisionId: base })).rejects.toMatchObject({ status: 404 });
    await expect(ctx.service.addHero({ actor, id: 'page-1', baseRevisionId: base, heroId: 'lib-hero', heroRevisionId: 'hero-revision-none' })).rejects.toMatchObject({ status: 404, code: 'website_hero_revision_not_found' });
    await expect(ctx.service.addHero({ actor, id: 'page-1', baseRevisionId: base, heroId: 'no-hero', heroRevisionId: ctx.libraryRevisionId })).rejects.toMatchObject({ status: 404 });
    await expect(ctx.service.addHero({ actor, id: 'page-1', baseRevisionId: base, heroId: 'lib-hero' })).rejects.toMatchObject({ status: 400 });
    await expect(ctx.service.addHero({ actor, id: 'page-1', baseRevisionId: 7 })).rejects.toMatchObject({ status: 400 });
    expect((await page(ctx.service, 'page-1')).latest.revisionId).toBe(base);
  });
  it.each([[null, 401], [{ id: 'publisher', is_active: false }, 403], [{ id: 'officer', is_active: true }, 403], [{ id: 'ungranted', is_active: true, role: 'admin' }, 403]])('refuses %j', async (who, status) => {
    const ctx = await setup();
    await expect(add(ctx, 'page-1', who)).rejects.toMatchObject({ status });
    expect(slots(await page(ctx.service, 'page-1'))).toHaveLength(3);
  });
  it('lets an editor add a hero, and the add changes no publication', async () => {
    const ctx = await setup();
    await add(ctx, 'page-1', editor);
    expect((await ctx.adapters.publicationStore.readPointer()).generation).toBe(1);
    expect((await ctx.adapters.publicationStore.readCurrent()).snapshot.pages.find(row => row.id === 'page-1').heroVariants).toHaveLength(3);
  });
});

describe('page list for the first screen', () => {
  it('gives address, template, group and whether the newest draft differs from the published page', async () => {
    const ctx = await setup();
    const rows = async () => Object.fromEntries((await ctx.service.listEntities({ actor })).entities.map(row => [row.id, row]));
    let list = await rows();
    expect(list['page-5']).toMatchObject({ path: '/buy', template: 'product', group: 'Main pages', hasUnpublishedChanges: false });
    expect(list['page-legal']).toMatchObject({ path: '/terms', template: 'legal', group: 'Legal', hasUnpublishedChanges: false });
    expect(list['page-fha']).toMatchObject({ path: '/loans/fha', template: 'program', group: 'Loan programs', hasUnpublishedChanges: false });
    expect(list['page-draft']).toMatchObject({ path: '/about', group: 'Company', publishedRevisionId: null, hasUnpublishedChanges: true });
    await add(ctx, 'page-fha', actor, false);
    list = await rows();
    expect(list['page-fha'].hasUnpublishedChanges).toBe(true);
    expect(list['page-fha'].latestRevisionId).not.toBe(list['page-fha'].publishedRevisionId);
    const pointer = await ctx.adapters.publicationStore.readPointer();
    await ctx.service.publishSelection({ actor, request: { requestId: 'publish-fha', basePublicationId: pointer.publicationId, selections: [{ kind: 'page', id: 'page-fha', revisionId: list['page-fha'].latestRevisionId, action: 'replace' }] } });
    list = await rows();
    expect(list['page-fha'].hasUnpublishedChanges).toBe(false);
    expect(list['page-5'].hasUnpublishedChanges).toBe(false);
    const all = (await ctx.service.listEntities({ actor, kind: 'all' })).entities;
    expect(all.find(row => row.kind === 'site')).not.toHaveProperty('template');
    expect(all.find(row => row.kind === 'site')).toMatchObject({ hasUnpublishedChanges: false });
  });
});
