import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(process.cwd(), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');

// A minimal element tree: enough for the library module, no browser needed.
class Element {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.listeners = {}; this.attrs = {}; this.className = ''; this.ownText = ''; this.disabled = false; }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(' '); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = []; this.ownText = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  click() { for (const listener of this.listeners.click || []) listener({ target: this }); }
}
const context = { window: {}, document: { createElement: tag => new Element(tag) } };
vm.runInNewContext(read('js/website-cms/library-screen.js'), context);
const { themes, blankContent, copyContent, problem, body, renderSource, MAX_NAME } = context.window.WebsiteLibraryScreen;

const entry = (name, category, headline = 'A headline') => ({ id: name, revisionId: `${name}-r1`, content: { name, category, hero: { id: name, active: false, headline, description: 'Text', desktopAlign: 'left', mobileAlign: 'center', overlayOpacity: 0.3, media: { kind: 'video', name: 'one' }, primary: { label: 'Go', href: '/buy' } } } });
const heroes = [entry('Spring home', 'Seasonal'), entry('Veterans first', 'Military'), entry('Holiday', 'Seasonal')];
const media = [{ kind: 'video', name: 'one' }, { kind: 'video', name: 'two' }];
const valid = () => ({ name: 'Summer', category: 'Seasonal', hero: { id: 'new-hero', active: false, headline: 'Hello', description: 'World', desktopAlign: 'left', mobileAlign: 'center', overlayOpacity: 0.4, media: media[0] } });

describe('hero library: new hero logic', () => {
  it('lists each theme once, sorted', () => expect(themes(heroes)).toEqual(['Military', 'Seasonal']));
  it('starts blank with the first background, no text and the chosen theme; a library without backgrounds cannot', () => {
    const blank = blankContent(media, 'Military');
    expect(blank).toMatchObject({ name: '', category: 'Military', hero: { active: false, headline: '', description: '', media: { kind: 'video', name: 'one' } } });
    blank.hero.media.name = 'changed'; expect(media[0].name).toBe('one');
    expect(blankContent([], 'Military')).toBeNull();
  });
  it('copies a library hero without changing it, and keeps the copied name inside the limit', () => {
    const source = entry('Spring home', 'Seasonal');
    const copy = copyContent(source);
    expect(copy.name).toBe('Spring home copy'); expect(copy.hero.primary).toEqual({ label: 'Go', href: '/buy' });
    copy.hero.primary.label = 'Changed'; expect(source.content.hero.primary.label).toBe('Go');
    const long = entry('x'.repeat(80), 'Seasonal');
    expect(copyContent(long).name).toHaveLength(MAX_NAME);
  });
  it('accepts a complete new hero', () => expect(problem(valid(), heroes)).toBe(''));
  it.each([
    ['no name', c => { c.name = '  '; }, /Enter a name/],
    ['a name over 80 characters', c => { c.name = 'x'.repeat(81); }, /at most 80/],
    ['a name that exists (other case, spaces)', c => { c.name = '  veterans FIRST '; }, /exists/],
    ['no theme', c => { c.category = ''; }, /theme/],
    ['a theme the library does not have', c => { c.category = 'Invented'; }, /theme/],
    ['no headline', c => { c.hero.headline = ' '; }, /headline/],
    ['no description', c => { c.hero.description = ''; }, /description/],
  ])('names the problem for %s', (label, change, pattern) => {
    const content = valid(); change(content);
    expect(problem(content, heroes)).toMatch(pattern);
  });
  it('builds the exact request body, with a trimmed name and a copy of the hero', () => {
    const content = valid(); content.name = '  Summer  ';
    const result = body(content);
    expect(Object.keys(result)).toEqual(['name', 'category', 'hero']);
    expect(result.name).toBe('Summer'); expect(result.hero).toEqual(content.hero);
    result.hero.headline = 'Changed'; expect(content.hero.headline).toBe('Hello');
  });
});

describe('hero library: the "Start from" row', () => {
  const buttons = container => container.children.filter(item => item.tagName === 'BUTTON');
  it('marks the chosen source, says what it is and calls the handlers', () => {
    const container = new Element('div'); const calls = [];
    const handlers = { chooseExisting: () => calls.push('existing'), chooseBlank: () => calls.push('blank') };
    renderSource(container, { kind: 'copy', name: 'Spring home' }, handlers);
    const [existing, blank] = buttons(container);
    expect(existing.attrs['aria-pressed']).toBe('true'); expect(blank.attrs['aria-pressed']).toBe('false');
    expect(container.textContent).toContain('Copy of Spring home.');
    existing.click(); blank.click(); expect(calls).toEqual(['existing', 'blank']);
    renderSource(container, { kind: 'blank' }, handlers);
    expect(buttons(container)[1].attrs['aria-pressed']).toBe('true'); expect(container.textContent).toContain('Blank design.');
  });
  it('turns Blank off with a visible reason when the library has no backgrounds', () => {
    const container = new Element('div');
    renderSource(container, { kind: 'copy', name: 'X' }, { chooseExisting() {}, chooseBlank() {} }, false);
    expect(buttons(container)[1].disabled).toBe(true);
    renderSource(container, { kind: 'blank' }, { chooseExisting() {}, chooseBlank() {} }, false);
    expect(container.textContent).toContain('no backgrounds, so Blank is off');
  });
  it('is loaded by the page between the page screen and the editor', () => {
    const html = read('website-cms.html');
    const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(match => match[1]);
    expect(scripts.indexOf('/js/website-cms/library-screen.js')).toBeGreaterThan(scripts.indexOf('/js/website-cms/page-screen.js'));
    expect(scripts.indexOf('/js/website-cms/library-screen.js')).toBeLessThan(scripts.indexOf('/js/website-cms/editor.js'));
  });
});
