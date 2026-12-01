import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const { createWebsiteCmsService } = require('../../../services/websiteCms/service');
const { createLocalCmsAdapters } = require('../../../services/websiteCms/local');
const { parseSiteSnapshot } = require('../../../contracts/website/v1');
const fixture = require('../../../contracts/website/v1/fixtures/published.json');
const roots = [];
const actor = { id: 'publisher', is_active: true };
const other = { id: 'second-admin', is_active: true };
const OFFICER = { kind: 'officer', id: 'officer-synthetic' };
const SITE = { kind: 'site', id: 'site' };

function seed() {
  const snapshot = structuredClone(fixture); const assets = {};
  for (const set of snapshot.media) for (const file of set.files) {
    const bytes = Buffer.from(`synthetic ${file.path}`); assets[file.path] = bytes;
    file.bytes = bytes.length; file.sha256 = createHash('sha256').update(bytes).digest('hex');
  }
  const manifest = Buffer.from(JSON.stringify(snapshot));
  return { snapshot, manifest, assets, pointer: { generation: 1, publicationId: snapshot.publicationId, manifestKey: `publications/${snapshot.publicationId}/snapshot.json`, sha256: createHash('sha256').update(manifest).digest('hex'), schemaVersion: 1, activatedAt: new Date().toISOString() } };
}
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'cms-provider-test-')); roots.push(root);
  const initial = seed();
  const adapters = await createLocalCmsAdapters({ editorialDirectory: join(root, 'editorial'), publicationDirectory: join(root, 'published'), seed: initial, grants: { publisher: ['website.edit', 'website.publish'], 'second-admin': ['website.edit', 'website.publish'] } });
  return { initial, adapters, service: createWebsiteCmsService(adapters) };
}
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function save(service, entity, change, who = actor) {
  const current = await service.getEntity({ actor: who, kind: entity.kind, id: entity.id });
  const content = structuredClone(current.latest.content); change(content);
  return service.saveRevision({ actor: who, entity, baseRevisionId: current.latest.revisionId, content });
}
const publish = (service, initialId, entity, revisionId, requestId, who = actor) => service.publishSelection({ actor: who, request: { requestId, basePublicationId: initialId, selections: [{ ...entity, revisionId, action: 'replace' }] } });

describe('application provider and Blink addresses (contract 1.2.0 and later)', () => {
  it('shares one contract version with the website and accepts a publication without the setting as the website application', () => {
    expect(require('../../../contracts/website/v1/contract-version.json').contractVersion).toBe('1.3.0');
    expect(fixture.site.applicationProvider).toBeUndefined();
    expect(() => parseSiteSnapshot(structuredClone(fixture))).not.toThrow();
  });

  it('lets an admin set the provider, and still protects every other company field', async () => {
    const { service } = await setup();
    const saved = await save(service, SITE, site => { site.applicationProvider = 'blink'; });
    expect(saved.revisionId).toBeTruthy();
    await expect(save(service, SITE, site => { site.company.legalName = 'Changed'; })).rejects.toMatchObject({ status: 422, code: 'website_protected_content' });
    await expect(save(service, SITE, site => { site.applicationProvider = 'carrier-pigeon'; })).rejects.toMatchObject({ status: 422 });
  });

  it('accepts an https Blink address on an officer, refuses http and other schemes, and keeps the slug locked', async () => {
    const { service } = await setup();
    await save(service, OFFICER, officer => { officer.blinkUrl = 'https://blink.example.test/apply/officer'; });
    await expect(save(service, OFFICER, officer => { officer.blinkUrl = 'http://blink.example.test/apply'; })).rejects.toMatchObject({ status: 422 });
    await expect(save(service, OFFICER, officer => { officer.blinkUrl = 'javascript:alert(1)'; })).rejects.toMatchObject({ status: 422 });
    await expect(save(service, OFFICER, officer => { officer.slug = 'another-slug'; })).rejects.toMatchObject({ status: 422, code: 'website_protected_content' });
  });

  it('allows an empty Blink address while the provider is the website application', async () => {
    const { service, initial } = await setup();
    const revision = await save(service, OFFICER, officer => { officer.biography = 'Updated biography'; });
    expect(await publish(service, initial.pointer.publicationId, OFFICER, revision.revisionId, 'own-provider')).toMatchObject({ status: 'active', generation: 2 });
  });

  it('refuses to publish the Blink provider while an officer has no address, naming the officer, and moves nothing', async () => {
    const { service, initial, adapters } = await setup();
    const revision = await save(service, SITE, site => { site.applicationProvider = 'blink'; });
    const attempt = publish(service, initial.pointer.publicationId, SITE, revision.revisionId, 'blink-missing');
    await expect(attempt).rejects.toMatchObject({ status: 422, code: 'website_blink_addresses_missing', details: [fixture.officers[0].name] });
    expect((await adapters.publicationStore.readPointer()).generation).toBe(1);
  });

  it('publishes Blink once every officer has an address, and the published snapshot carries both fields', async () => {
    const { service, initial, adapters } = await setup();
    const officer = await save(service, OFFICER, content => { content.blinkUrl = 'https://blink.example.test/apply/officer'; });
    const first = await publish(service, initial.pointer.publicationId, OFFICER, officer.revisionId, 'blink-officer');
    const site = await save(service, SITE, content => { content.applicationProvider = 'blink'; });
    const second = await service.publishSelection({ actor, request: { requestId: 'blink-site', basePublicationId: first.publicationId, selections: [{ ...SITE, revisionId: site.revisionId, action: 'replace' }] } });
    expect(second.generation).toBe(3);
    const { snapshot } = await adapters.publicationStore.readCurrent();
    expect(snapshot.site.applicationProvider).toBe('blink');
    expect(snapshot.officers[0].blinkUrl).toBe('https://blink.example.test/apply/officer');
  });
});

describe('publication history and rollback', () => {
  it('lists published releases newest first with who published them, and marks the live one', async () => {
    const { service, initial } = await setup();
    const one = await save(service, OFFICER, officer => { officer.biography = 'First'; });
    const first = await publish(service, initial.pointer.publicationId, OFFICER, one.revisionId, 'history-one');
    const two = await save(service, OFFICER, officer => { officer.biography = 'Second'; }, other);
    const second = await publish(service, first.publicationId, OFFICER, two.revisionId, 'history-two', other);
    const list = await service.listPublications({ actor });
    expect(list.current).toMatchObject({ publicationId: second.publicationId, generation: 3 });
    expect(list.publications.map(item => item.publicationId)).toEqual([second.publicationId, first.publicationId]);
    expect(list.publications[0]).toMatchObject({ isCurrent: true, kind: 'publish', actorId: 'second-admin' });
    expect(list.publications[1]).toMatchObject({ isCurrent: false, actorId: 'publisher' });
    expect(Number.isNaN(Date.parse(list.publications[0].at))).toBe(false);
  });

  it('refuses the history to someone with no grant', async () => {
    const { service } = await setup();
    await expect(service.listPublications({ actor: { id: 'nobody', is_active: true } })).rejects.toMatchObject({ status: 403 });
    await expect(service.listPublications({ actor: undefined })).rejects.toMatchObject({ status: 401 });
  });

  it('rolls back by making the earlier release current through a new generation, deletes nothing, and records who and when', async () => {
    const { service, initial, adapters } = await setup();
    const revision = await save(service, OFFICER, officer => { officer.biography = 'Rollback me'; });
    const published = await publish(service, initial.pointer.publicationId, OFFICER, revision.revisionId, 'rb-one');
    const result = await service.rollbackPublication({ actor: other, publicationId: initial.pointer.publicationId, requestId: 'rb-two', expectedGeneration: published.generation });
    expect(result).toMatchObject({ publicationId: initial.pointer.publicationId, generation: 3, status: 'active' });
    expect((await adapters.publicationStore.readPointer()).generation).toBe(3);
    // Both releases are still readable: nothing was deleted.
    expect((await adapters.publicationStore.readRelease(published.publicationId)).pointer.publicationId).toBe(published.publicationId);
    const list = await service.listPublications({ actor });
    expect(list.publications[0]).toMatchObject({ publicationId: initial.pointer.publicationId, kind: 'rollback', actorId: 'second-admin', isCurrent: true });
    expect(list.publications.some(item => item.publicationId === published.publicationId && !item.isCurrent)).toBe(true);
  });

  it('refuses a rollback to the publication that is already live, and a stale generation', async () => {
    const { service, initial } = await setup();
    const revision = await save(service, OFFICER, officer => { officer.biography = 'Live'; });
    const published = await publish(service, initial.pointer.publicationId, OFFICER, revision.revisionId, 'rb-live');
    await expect(service.rollbackPublication({ actor, publicationId: published.publicationId, requestId: 'rb-same', expectedGeneration: published.generation })).rejects.toMatchObject({ status: 409, code: 'website_publication_already_current' });
    await expect(service.rollbackPublication({ actor, publicationId: initial.pointer.publicationId, requestId: 'rb-stale', expectedGeneration: 1 })).rejects.toMatchObject({ status: 409 });
  });

  it('repeats a rollback request id safely', async () => {
    const { service, initial } = await setup();
    const revision = await save(service, OFFICER, officer => { officer.biography = 'Retry'; });
    const published = await publish(service, initial.pointer.publicationId, OFFICER, revision.revisionId, 'rb-retry-publish');
    const input = { actor, publicationId: initial.pointer.publicationId, requestId: 'rb-retry', expectedGeneration: published.generation };
    const first = await service.rollbackPublication(input);
    expect(await service.rollbackPublication(input)).toEqual(first);
  });
});
