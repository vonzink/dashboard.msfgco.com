import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(process.cwd(), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');

// A minimal element tree: enough for the page screen module, no browser needed.
class Element {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.listeners = {}; this.attrs = {}; this.className = ''; this.ownText = ''; this.style = {}; this.disabled = false; this.checked = false; }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(' '); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  append(...nodes) { for (const item of nodes) this.children.push(typeof item === 'string' ? Object.assign(new Element('#text'), { ownText: item }) : item); }
  replaceChildren(...nodes) { this.children = []; this.ownText = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  fire(type) { for (const listener of this.listeners[type] || []) listener({ target: this }); }
  all(test = () => true) { return this.children.flatMap(child => [child, ...child.all()]).filter(test); }
  querySelectorAll(selector) { expect(selector).toBe('[data-hero-action]'); return this.all(item => item.dataset.heroAction !== undefined); }
}
const screen = () => {
  const context = { window: {}, document: { createElement: tag => new Element(tag) } };
  vm.runInNewContext(read('js/website-cms/page-screen.js'), context);
  return context.window.WebsitePageScreen;
};
const { heroLimits, tabsFor, renderTabs, renderHeroes, setLocked, renderPreview } = screen();

const hero = (id, active = true, extra = {}) => ({ id, active, headline: `Headline ${id}`, description: `Text ${id}`, desktopAlign: 'left', overlayOpacity: 0.4, media: { kind: 'image' }, ...extra });
const page = (template, path, heroes, sections) => ({ template, path, heroVariants: heroes, sections });
const section = type => ({ type, id: type });
const ids = tabs => tabs.map(tab => tab.id);

describe('tabs of the page screen', () => {
  it('shows the Heroes tab where the contract allows heroes', () => {
    for (const template of ['home', 'division', 'product', 'program', 'faq', 'rates', 'glossary', 'standard']) expect(ids(tabsFor(page(template, '/x', [], [section('intro')])))).toContain('heroes');
  });
  it('has no Heroes tab on a legal page or the contact page', () => {
    expect(ids(tabsFor(page('legal', '/terms', [], [section('legal-prose')])))).toEqual(['text', 'sections']);
    expect(ids(tabsFor(page('standard', '/contact', [], [section('intro')])))).toEqual(['text', 'sections']);
  });
  it('keeps the Heroes tab for a page that already has heroes, so they can be removed', () => {
    expect(ids(tabsFor(page('legal', '/terms', [hero('hero-0')], [])))).toEqual(['heroes', 'text']);
  });
  it('shows Sections and FAQs only when the page has such sections', () => {
    expect(ids(tabsFor(page('home', '/', [hero('hero-0')], [section('intro'), section('faq')])))).toEqual(['heroes', 'text', 'sections', 'faqs']);
    expect(ids(tabsFor(page('faq', '/faq', [], [section('faq')])))).toEqual(['heroes', 'text', 'faqs']);
    expect(ids(tabsFor(page('standard', '/about', [], [])))).toEqual(['heroes', 'text']);
  });
  it('mirrors the contract limits', () => {
    expect(heroLimits('home', '/')).toEqual({ min: 1, max: 5 });
    expect(heroLimits('product', '/buy')).toEqual({ min: 0, max: 5 });
    expect(heroLimits('legal', '/terms')).toEqual({ min: 0, max: 0 });
    expect(heroLimits('standard', '/contact')).toEqual({ min: 0, max: 0 });
    expect(heroLimits('unknown', '/x')).toEqual({ min: 0, max: 0 });
  });
  it('marks the active tab and reports a click', () => {
    const bar = new Element('div'); const picked = [];
    renderTabs(bar, [{ id: 'heroes', label: 'Heroes' }, { id: 'text', label: 'Page text' }], 'text', id => picked.push(id));
    expect(bar.children.map(tab => tab.textContent)).toEqual(['Heroes', 'Page text']);
    expect(bar.children.map(tab => tab.attrs['aria-selected'])).toEqual(['false', 'true']);
    bar.children[0].fire('click');
    expect(picked).toEqual(['heroes']);
  });
});

function cards(model, overrides = {}) {
  const host = new Element('div'); const calls = [];
  const handlers = { toggle: (id, on) => calls.push(['toggle', id, on]), change: id => calls.push(['change', id]), remove: id => calls.push(['remove', id]), add: () => calls.push(['add']) };
  renderHeroes(host, { limits: { min: 0, max: 5 }, libraryCount: 4, recovering: false, ...model, ...overrides }, handlers);
  return { host, calls };
}
const model = (...heroes) => ({ heroes: heroes.map(item => ({ id: item.id, active: item.active, headline: item.headline, name: item.name || '', picture: `/p/${item.id}.jpg`, artwork: '' })) });
const control = (host, action, id) => host.all(item => item.dataset.heroAction === action && (!id || item.dataset.heroId === id))[0];

describe('hero cards', () => {
  it('draws one card per hero with picture, library name, active switch, Change and Remove', () => {
    const { host } = cards(model({ id: 'hero-0', active: true, headline: 'Head 0', name: 'Spring home' }, { id: 'hero-1', active: false, headline: 'Head 1' }));
    const items = host.all(item => item.className === 'hero-card');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('Spring home');
    expect(items[0].textContent).toContain('Head 0');
    expect(items[1].textContent).toContain('Head 1');
    expect(items[0].all(item => item.tagName === 'IMG')[0].src).toBe('/p/hero-0.jpg');
    expect(control(host, 'active', 'hero-0').checked).toBe(true);
    expect(control(host, 'active', 'hero-1').checked).toBe(false);
    expect(control(host, 'change', 'hero-1').textContent).toBe('Change');
    expect(control(host, 'remove', 'hero-1').textContent).toBe('Remove');
  });
  it('has no text field for headline, description, alignment, overlay or background, and no assignment block', () => {
    const { host } = cards(model({ id: 'hero-0', active: true, headline: 'H' }));
    expect(host.all(item => ['INPUT', 'TEXTAREA', 'SELECT'].includes(item.tagName) && item.type !== 'checkbox')).toHaveLength(0);
    expect(host.textContent).not.toMatch(/Assign from the shared library|Save hero assignment/);
  });
  it('sends change, remove, add and switch to the handlers', () => {
    const { host, calls } = cards(model({ id: 'hero-0', active: true, headline: 'H0' }, { id: 'hero-1', active: true, headline: 'H1' }));
    control(host, 'change', 'hero-1').fire('click');
    control(host, 'remove', 'hero-0').fire('click');
    control(host, 'add').fire('click');
    const box = control(host, 'active', 'hero-1'); box.checked = false; box.fire('change');
    expect(calls).toEqual([['change', 'hero-1'], ['remove', 'hero-0'], ['add'], ['toggle', 'hero-1', false]]);
  });
  it('turns Add off at the maximum and says why', () => {
    const five = model(...[0, 1, 2, 3, 4].map(n => ({ id: `hero-${n}`, active: true, headline: `H${n}` })));
    const { host } = cards(five);
    expect(control(host, 'add').disabled).toBe(true);
    expect(host.textContent).toContain('the most heroes it can have (5), so Add is off');
    expect(control(host, 'remove', 'hero-0').disabled).toBe(false);
  });
  it('turns Remove off at the minimum and says why (home page: 1)', () => {
    const { host } = cards(model({ id: 'hero-0', active: true, headline: 'H' }), { limits: { min: 1, max: 5 } });
    expect(control(host, 'remove', 'hero-0').disabled).toBe(true);
    expect(host.textContent).toContain('needs at least 1 hero, so Remove is off');
    expect(control(host, 'add').disabled).toBe(false);
  });
  it('turns Add and Change off, with the reason, when the library is empty', () => {
    const { host } = cards(model({ id: 'hero-0', active: true, headline: 'H' }), { libraryCount: 0 });
    expect(control(host, 'add').disabled).toBe(true);
    expect(control(host, 'change', 'hero-0').disabled).toBe(true);
    expect(host.textContent).toContain('hero library has no heroes');
  });
  it('locks every control while busy or waiting, and keeps a limited control off when unlocked', () => {
    const { host } = cards(model({ id: 'hero-0', active: true, headline: 'H' }), { limits: { min: 1, max: 5 } });
    setLocked(host, true);
    expect(host.querySelectorAll('[data-hero-action]').every(item => item.disabled)).toBe(true);
    setLocked(host, false);
    expect(control(host, 'change', 'hero-0').disabled).toBe(false);
    expect(control(host, 'remove', 'hero-0').disabled).toBe(true);
  });
  it('says so, with the reason, while a publication waits for a retry', () => {
    const { host } = cards(model({ id: 'hero-0', active: true, headline: 'H' }), { recovering: true });
    expect(host.textContent).toContain('Retry it first');
    expect(host.querySelectorAll('[data-hero-action]').every(item => item.disabled)).toBe(true);
  });
  it('explains an empty page', () => {
    const { host } = cards(model());
    expect(host.textContent).toContain('plain top area');
  });
});

describe('preview', () => {
  const helpers = { picture: item => `/pic/${item.id}.jpg`, artwork: () => '', buttons: () => ({ primary: { label: 'Apply now', href: '/apply' } }), content: (parent, kind) => parent.append(Object.assign(new Element('p'), { ownText: `body of ${kind}` })) };
  it('draws the first active hero, then the title, description and text', () => {
    const host = new Element('div');
    renderPreview(host, 'page', { title: 'Page title', description: 'Page description', heroVariants: [hero('hero-0', false), hero('hero-1'), hero('hero-2')] }, helpers);
    const block = host.all(item => item.className === 'panel-hero');
    expect(block).toHaveLength(1);
    expect(block[0].dataset.heroId).toBe('hero-1');
    expect(block[0].textContent).toContain('Headline hero-1');
    expect(block[0].textContent).toContain('Apply now');
    expect(block[0].all(item => item.tagName === 'IMG')[0].src).toBe('/pic/hero-1.jpg');
    expect(host.textContent).toContain('Page title');
    expect(host.textContent).toContain('Page description');
    expect(host.textContent).toContain('body of page');
  });
  it('shows no hero block when no hero is active (the page keeps its plain top)', () => {
    const host = new Element('div');
    renderPreview(host, 'page', { title: 'T', description: 'D', heroVariants: [hero('hero-0', false)] }, helpers);
    expect(host.all(item => item.className === 'panel-hero')).toHaveLength(0);
    expect(host.textContent).toContain('T');
  });
  it('draws only the content for an officer or the company details', () => {
    const host = new Element('div');
    renderPreview(host, 'officer', { name: 'Jo' }, helpers);
    expect(host.textContent).toBe('body of officer');
  });
});

describe('page screen wiring and removed parts', () => {
  const html = read('website-cms.html');
  const editor = read('js/website-cms/editor.js');
  it('loads the page screen module after the fields and before the editor', () => {
    const scripts = [...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*>/g)].map(match => match[1]);
    expect(scripts.indexOf('/js/website-cms/page-screen.js')).toBeGreaterThan(scripts.indexOf('/js/website-cms/content-fields.js'));
    expect(scripts.indexOf('/js/website-cms/page-screen.js')).toBeLessThan(scripts.indexOf('/js/website-cms/editor.js'));
  });
  it('removed the old page editor parts from the screen', () => {
    for (const gone of ['Content &amp; publishing', 'Website content <select', 'Refresh revisions', '1 · Edit', '2 · Review', 'Saved revision', 'Current publication', 'Choose a saved version', 'id="revision-picker"', 'id="refresh"', 'hero-fields', 'adoption-status', 'publication-id']) expect(html).not.toContain(gone);
  });
  it('removed the per-slot hero fields and assignment code from the editor', () => {
    for (const gone of ['renderAssignments', "'hero-assignment'", 'Save hero assignment', 'Assign from the shared library', 'data-assign-hero', 'hero-${index}-', 'assignment-${index}', "byId('revision-picker')", "byId('refresh')", 'adoption-status', 'state.media']) expect(editor).not.toContain(gone);
  });
  it('has the Save draft, Preview and Publish buttons in the right panel', () => {
    const panel = html.slice(html.indexOf('publish-panel'), html.indexOf('</aside>', html.indexOf('publish-panel')));
    for (const id of ['save-draft', 'preview-page-revision', 'review-publish']) expect(panel).toContain(`id="${id}"`);
    expect(panel).toMatch(/id="save-draft" type="submit" form="draft-form"/);
  });
  it('lets a hero action save unsaved text first instead of refusing', () => {
    expect(editor).not.toMatch(/Save or refresh your page edits/);
    expect(editor).toMatch(/if \(state\.dirty && !textIncluded\) base = await saveDraft\(\)/);
  });
});

describe('compact rows, picker search, home rule, live preview', () => {
  const { filterHeroes } = screen();
  const entry = (id, name, category, headline) => ({ id, content: { name, category, hero: { headline } } });
  const library = [entry('a', 'Spring home', 'Seasonal', 'Find the home that fits'), entry('b', 'Veterans first', 'Military', 'Your service earned this'), entry('c', 'Holiday gifts', 'Seasonal', 'Give the gift of home')];
  it('filters the picker by name, theme and headline, in any case', () => {
    expect(filterHeroes(library, 'veterans', '').map(e => e.id)).toEqual(['b']);
    expect(filterHeroes(library, 'MILITARY', '').map(e => e.id)).toEqual(['b']);
    expect(filterHeroes(library, 'gift of', '').map(e => e.id)).toEqual(['c']);
    expect(filterHeroes(library, 'home', '').map(e => e.id)).toEqual(['a', 'c']);
    expect(filterHeroes(library, 'home', 'Seasonal').map(e => e.id)).toEqual(['a', 'c']);
    expect(filterHeroes(library, '', 'Military').map(e => e.id)).toEqual(['b']);
    expect(filterHeroes(library, '  ', '')).toHaveLength(3);
    expect(filterHeroes(library, 'nothing', '')).toHaveLength(0);
  });
  const home = (...states) => model(...states.map((active, n) => ({ id: `hero-${n}`, active, headline: `H${n}` })));
  const reason = 'The homepage needs one active hero.';
  it('home: the last active hero cannot be switched off or removed, and the reason shows', () => {
    const { host } = cards(home(true, false, false), { requireActive: true });
    expect(control(host, 'active', 'hero-0').disabled).toBe(true);
    expect(control(host, 'remove', 'hero-0').disabled).toBe(true);
    expect(control(host, 'change', 'hero-0').disabled).toBe(false);
    expect(control(host, 'active', 'hero-1').disabled).toBe(false);
    expect(control(host, 'remove', 'hero-1').disabled).toBe(false);
    expect(host.textContent).toContain(reason);
  });
  it('home: with two active heroes both can be switched off or removed, with no reason line', () => {
    const { host } = cards(home(true, true), { requireActive: true });
    expect(control(host, 'active', 'hero-0').disabled).toBe(false);
    expect(control(host, 'remove', 'hero-1').disabled).toBe(false);
    expect(host.textContent).not.toContain(reason);
  });
  it('other pages may switch every hero off', () => {
    const { host } = cards(home(true), { requireActive: false });
    expect(control(host, 'active', 'hero-0').disabled).toBe(false);
    expect(host.textContent).not.toContain(reason);
  });
  it('the last-active switch stays off after unlocking', () => {
    const { host } = cards(home(true, false), { requireActive: true });
    setLocked(host, true); setLocked(host, false);
    expect(control(host, 'active', 'hero-0').disabled).toBe(true);
  });
  it('draws the preview from the content it is given, such as unsaved text', () => {
    const helpers = { picture: () => '', artwork: () => '', buttons: () => ({}), content: () => {} };
    const host = new Element('div');
    renderPreview(host, 'page', { title: 'Saved title', description: 'D', heroVariants: [] }, helpers);
    expect(host.textContent).toContain('Saved title');
    renderPreview(host, 'page', { title: 'Typed title', description: 'D', heroVariants: [] }, helpers);
    expect(host.textContent).toContain('Typed title');
    expect(host.textContent).not.toContain('Saved title');
  });
  const html = read('website-cms.html'); const editor = read('js/website-cms/editor.js'); const css = read('css/website-cms.css');
  it('has one slim top bar and no tall title or notice bar', () => {
    expect(html).not.toContain('<h1>Website publishing</h1>');
    expect(html).not.toContain('class="review-banner"');
    expect(html).toMatch(/<header class="cms-header">[\s\S]*Back to dashboard[\s\S]*id="environment-banner"/);
    expect(css).not.toMatch(/\.cms-header \{[^}]*padding: 32px/);
  });
  it('keeps hero rows to one small line', () => {
    expect(css).toMatch(/\.hero-card \{ grid-template-columns: 56px/);
    expect(css).toMatch(/\.hero-card-body strong, \.hero-card-body \.muted \{ white-space: nowrap/);
  });
  it('wires the picker: focus on open, Enter picks the first, current hero marked', () => {
    expect(editor).toContain("byId('hero-picker').showModal(); byId('picker-search').focus();");
    expect(editor).toMatch(/event\.key === 'Enter'[^]*tiles\[0\]\?\.click\(\)/);
    expect(editor).toMatch(/event\.key === 'Escape'[^]*byId\('hero-picker'\)\.close\(\)/);
    expect(editor).toContain('In this slot now');
    expect(editor).toContain('picker-headline');
  });
  it('wires the live preview and the Not saved yet mark, and the old note is gone', () => {
    expect(editor).toMatch(/function livePreview\(\)[^]*renderPagePreview\(readEditor\(\)\)/);
    expect(html).toContain('Not saved yet');
    expect(html).not.toContain('Unsaved text changes are not shown here');
  });
});
