/* First screen of the website editor: grouped page list, three part tiles, history link.
 * It only draws what the server sent; the server decides who may see the list. */
(function () {
  'use strict';
  const GROUPS = ['Main pages', 'Loan programs', 'Company', 'Legal'];
  const TILES = [
    { part: 'officers', title: 'Loan officers', note: 'Edit loan officer profiles.' },
    { part: 'site', title: 'Company details', note: 'Edit company contact details and the application provider.' },
    { part: 'library', title: 'Hero library', note: 'Edit the shared hero designs that pages use.' },
  ];
  function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
  }
  const pageName = page => page.path === '/' ? 'Homepage' : page.title;
  // Home page first, then alphabetical by name.
  const byOrder = (a, b) => (b.path === '/') - (a.path === '/') || pageName(a).localeCompare(pageName(b));

  function render(container, entities, handlers) {
    container.replaceChildren();
    if (!Array.isArray(entities)) return;
    const pages = entities.filter(entity => entity.kind === 'page');
    // The server gives every page a group. An unknown one is shown as a main page, never hidden.
    const groupOf = page => GROUPS.includes(page.group) ? page.group : GROUPS[0];
    for (const name of GROUPS) {
      const inGroup = pages.filter(page => groupOf(page) === name).sort(byOrder);
      if (!inGroup.length) continue;
      const section = node('section', undefined, 'home-group');
      const list = node('ul', undefined, 'page-list');
      for (const page of inGroup) {
        const item = node('li');
        const row = node('button', undefined, 'page-row'); row.type = 'button'; row.dataset.pageId = page.id;
        const state = page.hasUnpublishedChanges ? 'Draft not published' : 'Published';
        row.append(node('strong', pageName(page)), node('span', page.path, 'page-row-path'), node('span', state, `badge ${page.hasUnpublishedChanges ? 'badge-draft' : ''}`));
        row.addEventListener('click', () => handlers.openPage(page));
        item.append(row); list.append(item);
      }
      section.append(node('h3', name), list);
      container.append(section);
    }
    const tiles = node('div', undefined, 'home-tiles');
    for (const tile of TILES) {
      const button = node('button', undefined, 'home-tile'); button.type = 'button'; button.dataset.tile = tile.part;
      button.append(node('strong', tile.title), node('span', tile.note, 'muted'));
      button.addEventListener('click', () => handlers.openPart(tile.part));
      tiles.append(button);
    }
    const history = node('button', 'Publication history and rollback', 'button secondary'); history.type = 'button'; history.dataset.action = 'history';
    history.addEventListener('click', () => handlers.openHistory());
    container.append(tiles, history);
  }
  window.WebsiteHomeScreen = { render };
})();
