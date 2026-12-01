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

// Preview data: names, groups and state are chosen here, only to show the layout.
const plan = [
  ['/', 'Homepage', 'Main pages', false], ['/buy', 'Purchase', 'Main pages', true], ['/refinance', 'Refinance', 'Main pages', false],
  ['/veterans', 'VA loans', 'Loan programs', true], ['/reverse', 'Reverse mortgage', 'Loan programs', false], ['/investment', 'Investment property loans', 'Loan programs', false], ['/home-equity', 'Home equity', 'Loan programs', false],
  ['/contact', 'Contact us', 'Company', false], ['/about', 'About us', 'Company', true], ['/careers', 'Careers', 'Company', false],
  ['/privacy', 'Privacy policy', 'Legal', false], ['/terms', 'Terms of use', 'Legal', false],
];
const entries = new Map();
let counter = 0;
const add = (kind, id, content, group, draft) => {
  const base = { revisionId: `${kind}-${id}-1`, content: clone(content) };
  const latest = draft ? { revisionId: `${base.revisionId}-draft`, content: clone(content) } : base;
  entries.set(`${kind}/${id}`, { entity: { kind, id }, group, latest, published: base, revisions: draft ? [base, latest] : [base] });
};
plan.forEach(([path, title, group, draft], index) => {
  const source = clone(fixture.pages.find(page => page.path === path) || fixture.pages[7]);
  Object.assign(source, { id: `page-${index}`, path, title });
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
  const api = url.pathname.replace(/^\/api\/website-cms/, '');
  if (api === url.pathname) { res.writeHead(404); return res.end(); }
  if (api === '/hero-library') return json({ error: 'unconfigured' }, 404);
  if (api === '/entities') return json({ entities: [...entries.values()].map(summary), publication });
  if (api === '/publications' && req.method === 'GET') return json({ current: publication, publications: history });
  const match = /^\/entities\/(page|officer|site)\/([^/]+)(\/revisions)?$/.exec(api);
  if (match) {
    const entry = entries.get(`${match[1]}/${decodeURIComponent(match[2])}`);
    if (!entry) return json({ error: 'not_found' }, 404);
    if (req.method === 'GET') return json({ ...clone(entry), publication, photoAssets: [fixture.officers[0].photoAsset] });
    let body = ''; req.on('data', chunk => { body += chunk; });
    return req.on('end', () => { const saved = { revisionId: `preview-draft-${++counter}`, content: JSON.parse(body).content }; entry.latest = saved; entry.revisions.push(clone(saved)); json({ revisionId: saved.revisionId }); });
  }
  json({ error: 'not_in_preview' }, 404);
}).listen(port, '127.0.0.1', () => console.log(`Website editor preview: http://127.0.0.1:${port}/website-cms.html (sample data, kept in memory)`));
