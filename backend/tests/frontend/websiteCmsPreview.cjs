/* global __dirname, process, URL, console */
// Local preview of the website editor. No login, no database, no AWS: every API answer
// comes from the contract fixture, held in memory, and is lost when the process stops.
//   node tests/frontend/websiteCmsPreview.cjs        (from backend/; then open the URL it prints)
const http = require('node:http');
const { readFileSync, existsSync } = require('node:fs');
const { resolve, extname } = require('node:path');
const root = resolve(__dirname, '../../..');
const fixture = JSON.parse(readFileSync(resolve(root, 'backend/contracts/website/v1/fixtures/published.json')));
const clone = value => JSON.parse(JSON.stringify(value));
const port = Number(process.env.PORT || 3500);

// Hero limits by template, as in the contract (the preview refuses what the server would refuse).
const limits = { home: [1, 5], legal: [0, 0], division: [0, 5], product: [0, 5], standard: [0, 5] };
// Hero library: names, themes and pictures are chosen here, only to show the layout.
const designs = [
  ['Spring home', 'Seasonal', 'Find the home that fits your life', 'spring', 210], ['Veterans first', 'Military', 'Your service earned this benefit', 'veterans', 120],
  ['Holiday gifts', 'Seasonal', 'Give the gift of home this season', 'holiday', 350], ['First home', 'Purchase', 'Buying your first home, step by step', 'purchase', 30],
  ['Rate watch', 'Refinance', 'See if a lower payment is waiting', 'refinance', 175], ['Reverse mortgage', 'Seniors', 'Stay in the home you love', 'seniors', 265],
];
const library = designs.map(([name, category, headline, slug, hue], index) => ({
  id: `lib-${index}`, revisionId: `lib-${index}-r1`,
  content: { name, category, hero: { id: `lib-${index}`, active: false, headline, description: `${name}. Short sample text for the preview of this hero.`, desktopAlign: 'left', mobileAlign: 'center', overlayOpacity: 0.35, media: { kind: 'image', desktopAsset: `/media/synthetic/${slug}-${hue}.jpg`, mobileAsset: `/media/synthetic/${slug}-${hue}.jpg` }, primary: { label: 'Start my application', href: '/apply/buy' }, secondary: { label: 'Explore the options', href: '#options' } } },
}));
const slotFrom = (design, id, active = true) => ({ ...clone(design.content.hero), id, active });

const legalProse = [{ type: 'legal-prose', id: 'terms', heading: 'Terms of use', effectiveDate: '2026-01-01', body: [{ type: 'paragraph', content: [{ type: 'text', text: 'Sample legal text for the preview.' }] }] }];
// path, name, group, draft, template, library designs on the page
const plan = [
  ['/', 'Homepage', 'Main pages', false, 'home', [0, 1, 2, 3, 4]], ['/buy', 'Purchase', 'Main pages', true, 'product', [3]], ['/refinance', 'Refinance', 'Main pages', false, 'product', [4]],
  ['/veterans', 'VA loans', 'Loan programs', true, 'division', [1, 2]], ['/reverse', 'Reverse mortgage', 'Loan programs', false, 'division', [5]], ['/investment', 'Investment property loans', 'Loan programs', false, 'division', []], ['/home-equity', 'Home equity', 'Loan programs', false, 'division', []],
  ['/contact', 'Contact us', 'Company', false, 'standard', []], ['/about', 'About us', 'Company', true, 'standard', [0]], ['/careers', 'Careers', 'Company', false, 'standard', []],
  ['/privacy', 'Privacy policy', 'Legal', false, 'legal', []], ['/terms', 'Terms of use', 'Legal', false, 'legal', []],
];
const entries = new Map();
let counter = 0;
const add = (kind, id, content, group, draft) => {
  const base = { revisionId: `${kind}-${id}-1`, content: clone(content) };
  const latest = draft ? { revisionId: `${base.revisionId}-draft`, content: clone(content) } : base;
  entries.set(`${kind}/${id}`, { entity: { kind, id }, group, latest, published: base, revisions: draft ? [base, latest] : [base] });
};
plan.forEach(([path, title, group, draft, template, heroes], index) => {
  const source = clone(fixture.pages.find(page => page.path === path) || fixture.pages[7]);
  Object.assign(source, { id: `page-${index}`, path, title, template });
  source.heroVariants = heroes.map((design, slot) => slotFrom(library[design], `hero-${slot}`, slot !== 1 || path !== '/'));
  if (template === 'legal') source.sections = clone(legalProse);
  if (template === 'standard' && !source.sections.length) source.sections = [{ type: 'intro', id: 'intro', heading: title, body: [{ type: 'paragraph', content: [{ type: 'text', text: 'Sample introduction text for the preview.' }] }] }];
  add('page', source.id, source, group, draft);
});
add('officer', fixture.officers[0].id, fixture.officers[0], undefined, false);
add('site', 'company-settings', fixture.site, undefined, false);
let publication = { publicationId: 'pub-preview-2', generation: 2 };
const history = [
  { publicationId: 'pub-preview-2', kind: 'publish', actorName: 'Preview Admin', at: '2026-12-01T15:00:00.000Z', isCurrent: true },
  { publicationId: 'pub-preview-1', kind: 'initial', actorName: 'Initial release', at: '2026-11-29T12:00:00.000Z', isCurrent: false },
];
const title = e => e.latest.content.title || e.latest.content.name || 'Company contact details';
const summary = e => ({ kind: e.entity.kind, id: e.entity.id, path: e.entity.kind === 'page' ? e.latest.content.path : e.entity.kind === 'officer' ? `/loan-officers/${e.latest.content.slug}` : '/contact', title: title(e), publishedRevisionId: e.published?.revisionId, hasUnpublishedChanges: e.published?.revisionId !== e.latest.revisionId, ...(e.entity.kind === 'page' ? { template: e.latest.content.template, group: e.group } : {}) });
const types = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png' };

// Saves a new draft revision and answers its id, or the status the server would answer.
function save(entry, baseRevisionId, change) {
  if (baseRevisionId !== entry.latest.revisionId) return { status: 409 };
  const content = clone(entry.latest.content);
  const refused = change(content);
  const [min, max] = entry.entity.kind === 'page' ? limits[content.template] || [0, 0] : [0, 0];
  if (refused || (entry.entity.kind === 'page' && (content.heroVariants.length < min || content.heroVariants.length > max))) return { status: 422 };
  const saved = { revisionId: `preview-draft-${++counter}`, content };
  entry.latest = saved; entry.revisions.push(clone(saved));
  return { status: 200, body: { revisionId: saved.revisionId } };
}
const picture = path => { const hue = [...path].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7); return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="hsl(${hue} 45% 28%)"/><stop offset="1" stop-color="hsl(${(hue + 50) % 360} 55% 14%)"/></linearGradient></defs><rect width="640" height="400" fill="url(#g)"/></svg>`; };

http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const json = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (url.pathname === '/' || url.pathname === '/website-cms.html') {
    const html = readFileSync(resolve(root, 'website-cms.html'), 'utf8').replace(/<script data-dashboard-auth\b[^>]*><\/script>/g, '').replace('name="website-cms-csrf" content=""', 'name="website-cms-csrf" content="preview"');
    res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(html);
  }
  if (/^\/(js|css)\//.test(url.pathname)) {
    const file = resolve(root, `.${url.pathname}`);
    if (file.startsWith(root) && existsSync(file)) { res.writeHead(200, { 'Content-Type': types[extname(file)] || 'text/plain' }); return res.end(readFileSync(file)); }
  }
  if (url.pathname.startsWith('/media/') || url.pathname.startsWith('/heroes/')) { res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return res.end(picture(url.pathname)); }
  const api = url.pathname.replace(/^\/api\/website-cms/, '');
  if (api === url.pathname) { res.writeHead(404); return res.end(); }
  // The background list: the distinct media the library heroes use (the real server lists its catalog's).
  if (api === '/hero-library' && req.method === 'GET') return json({ heroes: clone(library), media: [...new Map(library.map(item => [JSON.stringify(item.content.hero.media), item.content.hero.media])).values()].map(clone), artwork: [] });
  const libraryOne = /^\/hero-library\/([^/]+)$/.exec(api);
  if (libraryOne) {
    const design = library.find(item => item.id === decodeURIComponent(libraryOne[1]));
    return design ? json({ id: design.id, latest: { revisionId: design.revisionId, content: clone(design.content) }, revisions: [{ revisionId: design.revisionId, content: clone(design.content) }] }) : json({ error: 'not_found' }, 404);
  }
  if (api === '/entities') return json({ entities: [...entries.values()].map(summary), publication });
  if (api === '/publications' && req.method === 'GET') return json({ current: publication, publications: history });
  let body = ''; req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    const data = body ? JSON.parse(body) : {};
    if (api === '/publications' && req.method === 'POST') {
      const selection = data.selections[0]; const entry = entries.get(`${selection.kind}/${selection.id}`);
      entry.published = clone(entry.revisions.find(revision => revision.revisionId === selection.revisionId));
      publication = { publicationId: `pub-preview-${publication.generation + 1}`, generation: publication.generation + 1 };
      return json(publication);
    }
    // Creates a library hero in memory, with the checks the server makes (name, theme, headline).
    if (api === '/hero-library' && req.method === 'POST') {
      const name = typeof data.name === 'string' ? data.name.trim() : '';
      if (!name || name.length > 80) return json({ error: 'website_hero_name_invalid' }, 422);
      if (library.some(item => item.content.name.toLowerCase() === name.toLowerCase())) return json({ error: 'website_hero_name_taken' }, 409);
      if (!library.some(item => item.content.category === data.category)) return json({ error: 'website_hero_category_invalid' }, 422);
      if (!data.hero?.headline || !data.hero?.description) return json({ error: 'website_hero_content_invalid' }, 422);
      const id = `lib-custom-${++counter}`;
      library.push({ id, revisionId: `${id}-r1`, content: { name, category: data.category, hero: { ...clone(data.hero), id, active: false } } });
      return json({ id, revisionId: `${id}-r1` });
    }
    const hero = /^\/entities\/page\/([^/]+)\/(hero-assignments|heroes)$/.exec(api);
    if (hero && req.method === 'POST') {
      const entry = entries.get(`page/${decodeURIComponent(hero[1])}`);
      if (!entry) return json({ error: 'not_found' }, 404);
      const design = library.find(item => item.id === data.heroId && item.revisionId === data.heroRevisionId);
      if (!design) return json({ error: 'website_hero_revision_not_found' }, 404);
      const saved = save(entry, data.baseRevisionId, content => {
        if (hero[2] === 'heroes') { const used = content.heroVariants.map(item => Number(/^hero-(\d+)$/.exec(item.id)?.[1] ?? -1)); content.heroVariants.push(slotFrom(design, `hero-${Math.max(-1, ...used) + 1}`)); return false; }
        const index = content.heroVariants.findIndex(item => item.id === data.slotId);
        if (index < 0) return true;
        content.heroVariants[index] = slotFrom(design, data.slotId, data.active); return false;
      });
      return json(saved.body || { error: 'website_content_invalid' }, saved.status);
    }
    const match = /^\/entities\/(page|officer|site)\/([^/]+)(\/revisions)?$/.exec(api);
    if (match) {
      const entry = entries.get(`${match[1]}/${decodeURIComponent(match[2])}`);
      if (!entry) return json({ error: 'not_found' }, 404);
      if (req.method === 'GET') return json({ ...clone(entry), publication, photoAssets: [fixture.officers[0].photoAsset] });
      const saved = save(entry, data.baseRevisionId, content => { Object.keys(content).forEach(key => delete content[key]); Object.assign(content, clone(data.content)); return false; });
      return json(saved.body || { error: 'website_revision_conflict' }, saved.status);
    }
    json({ error: 'not_in_preview' }, 404);
  });
}).listen(port, '127.0.0.1', () => console.log(`Website editor preview: http://127.0.0.1:${port}/website-cms.html (sample data, kept in memory)`));
