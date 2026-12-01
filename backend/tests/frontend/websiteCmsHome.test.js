import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(process.cwd(), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');

// A minimal element tree: enough for the first screen module, no browser needed.
class Element {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.listeners = {}; this.attrs = {}; this.hidden = false; this.className = ''; this.ownText = ''; }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(' '); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  append(...nodes) { for (const item of nodes) this.children.push(typeof item === 'string' ? Object.assign(new Element('#text'), { ownText: item }) : item); }
  replaceChildren(...nodes) { this.children = []; this.ownText = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  click() { for (const listener of this.listeners.click || []) listener({ target: this }); }
  all(test = () => true) { return this.children.flatMap(child => [child, ...child.all()]).filter(test); }
}

function load() {
  const context = { window: {}, document: { createElement: tag => new Element(tag) } };
  vm.runInNewContext(read('js/website-cms/home-screen.js'), context);
  return context.window.WebsiteHomeScreen;
}

const page = (id, path, title, group, hasUnpublishedChanges = false) => ({ kind: 'page', id, path, title, group, hasUnpublishedChanges, publishedRevisionId: 'r1' });
const entities = [
  page('legal-1', '/privacy', 'Privacy policy', 'Legal'),
  page('about', '/about', 'About us', 'Company', true),
  page('refi', '/refinance', 'Refinance', 'Main pages'),
  page('buy', '/buy', 'Purchase', 'Main pages', true),
  page('home', '/', 'MSFG home title', 'Main pages'),
  page('va', '/veterans', 'VA loans', 'Loan programs'),
  page('fha', '/fha', 'FHA loans', 'Loan programs'),
  { kind: 'officer', id: 'o1', path: '/loan-officers/jo', title: 'Jo Officer', hasUnpublishedChanges: false },
  { kind: 'site', id: 'company-settings', path: '/contact', title: 'Company contact details', hasUnpublishedChanges: false },
];

function show(...args) {
  const list = args.length ? args[0] : entities;
  const handlers = args[1] || {};
  const home = load();
  const container = new Element('div');
  const calls = { pages: [], parts: [], history: 0 };
  home.render(container, list, { openPage: item => calls.pages.push(item.id), openPart: name => calls.parts.push(name), openHistory: () => { calls.history += 1; }, ...handlers });
  return { container, calls, home };
}
const headings = container => container.all(item => item.tagName === 'H3').map(item => item.textContent);
const rows = container => container.all(item => item.tagName === 'BUTTON' && item.className.includes('page-row'));

describe('website editor first screen', () => {
  it('shows the four groups in order, and skips an empty group', () => {
    expect(headings(show().container)).toEqual(['Main pages', 'Loan programs', 'Company', 'Legal']);
    const noLegal = entities.filter(item => item.group !== 'Legal');
    expect(headings(show(noLegal).container)).toEqual(['Main pages', 'Loan programs', 'Company']);
  });

  it('shows name, address and state on each row', () => {
    const { container } = show();
    const buy = rows(container).find(row => row.dataset.pageId === 'buy');
    expect(buy.textContent).toContain('Purchase');
    expect(buy.textContent).toContain('/buy');
    expect(buy.textContent).toContain('Draft not published');
    const refi = rows(container).find(row => row.dataset.pageId === 'refi');
    expect(refi.textContent).toContain('Published');
    expect(refi.textContent).not.toContain('Draft not published');
  });

  it('puts the home page first in its group, then sorts by name', () => {
    const { container } = show();
    const main = rows(container).filter(row => ['home', 'refi', 'buy'].includes(row.dataset.pageId)).map(row => row.dataset.pageId);
    expect(main).toEqual(['home', 'buy', 'refi']);
    expect(rows(container).filter(row => ['va', 'fha'].includes(row.dataset.pageId)).map(row => row.dataset.pageId)).toEqual(['fha', 'va']);
  });

  it('lists only pages, not officers or the company entity', () => {
    expect(rows(show().container)).toHaveLength(7);
  });

  it('opens the page when its row is clicked', () => {
    const { container, calls } = show();
    rows(container).find(row => row.dataset.pageId === 'va').click();
    expect(calls.pages).toEqual(['va']);
  });

  it('shows three tiles that open their parts', () => {
    const { container, calls } = show();
    const tiles = container.all(item => item.tagName === 'BUTTON' && item.className.includes('home-tile'));
    expect(tiles.map(tile => tile.dataset.tile)).toEqual(['officers', 'site', 'library']);
    expect(tiles.map(tile => tile.children[0].textContent)).toEqual(['Loan officers', 'Company details', 'Hero library']);
    tiles.forEach(tile => tile.click());
    expect(calls.parts).toEqual(['officers', 'site', 'library']);
  });

  it('has a link to publication history and rollback', () => {
    const { container, calls } = show();
    const link = container.all(item => item.dataset.action === 'history')[0];
    expect(link.textContent).toBe('Publication history and rollback');
    link.click();
    expect(calls.history).toBe(1);
  });

  it('renders nothing when the server gave no entity list (a non-admin)', () => {
    for (const denied of [undefined, null, 'login page', {}]) {
      const { container } = show(denied);
      expect(container.children).toHaveLength(0);
    }
  });

  it('puts a page with an unknown group under Main pages, so it never disappears', () => {
    const { container } = show([page('x', '/new', 'New page', undefined)]);
    expect(headings(container)).toEqual(['Main pages']);
    expect(rows(container)).toHaveLength(1);
  });
});

describe('website editor wiring', () => {
  it('loads the first screen module before the editor, and hides every screen until the list loads', () => {
    const html = read('website-cms.html');
    const scripts = [...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*>/g)].map(match => match[1]);
    expect(scripts.indexOf('/js/website-cms/home-screen.js')).toBeGreaterThan(scripts.indexOf('/js/website-cms/content-fields.js'));
    expect(scripts.indexOf('/js/website-cms/home-screen.js')).toBeLessThan(scripts.indexOf('/js/website-cms/editor.js'));
    expect(html).toMatch(/id="home-screen"[^>]*hidden/);
    for (const part of ['library', 'editor', 'history']) expect(html).toMatch(new RegExp(`data-part="${part}"[^>]*hidden`));
    expect(html).toMatch(/id="back-home"/);
  });
});
