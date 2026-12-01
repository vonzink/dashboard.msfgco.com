/* Page screen of the website editor: tabs, hero cards, the preview drawn in HTML.
 * Pure drawing with injected data and handlers. It saves nothing; editor.js does that. */
(function () {
  'use strict';
  // Hero counts per template. This mirrors `heroLimitsByTemplate` in the contract
  // (backend/contracts/website/v1/validate.cjs). The server still enforces the real rule.
  const LIMITS = {
    home: { min: 1, max: 5 }, legal: { min: 0, max: 0 }, 'officer-profile': { min: 0, max: 0 }, sitemap: { min: 0, max: 0 },
    division: { min: 0, max: 5 }, product: { min: 0, max: 5 }, program: { min: 0, max: 5 }, faq: { min: 0, max: 5 },
    rates: { min: 0, max: 5 }, glossary: { min: 0, max: 5 }, 'officer-directory': { min: 0, max: 0 }, standard: { min: 0, max: 5 },
  };
  function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
  }
  // An unknown template gets no hero tab; the server would refuse it anyway.
  const heroLimits = (template, path) => path === '/contact' ? { min: 0, max: 0 } : LIMITS[template] || { min: 0, max: 0 };

  function tabsFor(content) {
    const limits = heroLimits(content.template, content.path);
    const sections = content.sections || [];
    const tabs = [];
    if (limits.max > 0 || (content.heroVariants || []).length) tabs.push({ id: 'heroes', label: 'Heroes' });
    tabs.push({ id: 'text', label: 'Page text' });
    if (sections.some(section => section.type !== 'faq')) tabs.push({ id: 'sections', label: 'Sections' });
    if (sections.some(section => section.type === 'faq')) tabs.push({ id: 'faqs', label: 'FAQs' });
    return tabs;
  }

  // The picker's search: name, theme and headline, any case; an empty theme means all.
  function filterHeroes(entries, query, category) {
    const text = String(query || '').trim().toLowerCase();
    return entries.filter(entry => (!category || entry.content.category === category) && `${entry.content.name} ${entry.content.category} ${entry.content.hero.headline}`.toLowerCase().includes(text));
  }

  function renderTabs(container, tabs, activeId, onSelect) {
    container.replaceChildren();
    for (const tab of tabs) {
      const button = node('button', tab.label, 'tab'); button.type = 'button'; button.dataset.tab = tab.id;
      button.setAttribute('role', 'tab'); button.setAttribute('aria-selected', String(tab.id === activeId));
      button.addEventListener('click', () => onSelect(tab.id));
      container.append(button);
    }
  }

  // Why Add, Change or Remove is off. Every off button has one of these lines on the screen.
  function heroNotes(limits, count, libraryCount, recovering, onlyActive) {
    const notes = [];
    if (onlyActive) notes.push('The homepage needs one active hero.');
    if (recovering) notes.push('A publication is waiting to be retried. Retry it first, then edit heroes.');
    if (!libraryCount) notes.push('The hero library has no heroes to choose from, so Add and Change are off.');
    if (count >= limits.max) notes.push(`This page has the most heroes it can have (${limits.max}), so Add is off.`);
    if (count <= limits.min) notes.push(limits.min ? `This page needs at least ${limits.min} hero, so Remove is off.` : 'This page has no heroes, so Remove is off.');
    return notes;
  }

  // model: { heroes: [{ id, active, name, headline, picture, artwork }], limits, libraryCount, recovering, requireActive }
  // requireActive (the home page): an action that would leave no active hero is off, with a reason.
  function renderHeroes(container, model, handlers) {
    container.replaceChildren();
    const count = model.heroes.length;
    const activeCount = model.heroes.filter(hero => hero.active).length;
    let onlyActive = false;
    const list = node('ul', undefined, 'hero-cards');
    for (const hero of model.heroes) {
      const item = node('li', undefined, 'hero-card'); item.dataset.heroId = hero.id;
      const visual = node('span', undefined, 'hero-card-image');
      if (hero.picture) { const picture = node('img'); picture.src = hero.picture; picture.alt = ''; picture.loading = 'lazy'; visual.append(picture); }
      if (hero.artwork) { const art = node('img', undefined, 'hero-card-artwork'); art.src = hero.artwork; art.alt = ''; visual.append(art); }
      const lastActive = !!model.requireActive && hero.active && activeCount <= 1;
      if (lastActive) onlyActive = true;
      const body = node('span', undefined, 'hero-card-body');
      body.append(node('strong', hero.name || hero.headline));
      if (hero.name && hero.name !== hero.headline) body.append(node('span', hero.headline, 'muted'));
      const toggle = node('label', undefined, 'hero-switch');
      const box = node('input'); box.type = 'checkbox'; box.checked = hero.active; box.dataset.heroAction = 'active'; box.dataset.heroId = hero.id;
      box.disabled = lastActive; box.dataset.limited = lastActive ? '1' : '';
      box.setAttribute('role', 'switch');
      box.addEventListener('change', () => handlers.toggle(hero.id, box.checked));
      toggle.append(box, node('span', 'Active'));
      const change = node('button', 'Change', 'button secondary'); change.type = 'button'; change.dataset.heroAction = 'change'; change.dataset.heroId = hero.id;
      change.disabled = !model.libraryCount; change.dataset.limited = change.disabled ? '1' : '';
      change.addEventListener('click', () => handlers.change(hero.id));
      const remove = node('button', 'Remove', 'button secondary'); remove.type = 'button'; remove.dataset.heroAction = 'remove'; remove.dataset.heroId = hero.id;
      remove.disabled = count <= model.limits.min || lastActive; remove.dataset.limited = remove.disabled ? '1' : '';
      remove.addEventListener('click', () => handlers.remove(hero.id));
      item.append(visual, body, toggle, change, remove);
      list.append(item);
    }
    if (!count) list.append(node('li', 'This page has no heroes. It shows its plain top area.', 'muted'));
    const add = node('button', 'Add a hero', 'button'); add.type = 'button'; add.dataset.heroAction = 'add';
    add.disabled = !model.libraryCount || count >= model.limits.max; add.dataset.limited = add.disabled ? '1' : '';
    add.addEventListener('click', () => handlers.add());
    const row = node('div', undefined, 'hero-add-row'); row.append(add);
    const notes = node('div', undefined, 'hero-notes');
    for (const text of heroNotes(model.limits, count, model.libraryCount, model.recovering, onlyActive)) notes.append(node('p', text, 'muted'));
    container.append(list, row, notes);
    setLocked(container, !!model.recovering);
  }
  // Busy or waiting for a retry: every control is off. A limit keeps its own control off.
  function setLocked(container, locked) {
    for (const control of container.querySelectorAll('[data-hero-action]')) control.disabled = locked || control.dataset.limited === '1';
  }

  // The first active hero as a block, then the page text. Nothing here opens a link.
  // helpers: { picture(hero), artwork(hero), buttons(hero) -> { primary, secondary }, content(parent, kind, content) }
  function renderPreview(container, kind, content, helpers) {
    container.replaceChildren();
    if (!content) { container.append(node('p', 'Nothing to preview yet.', 'muted')); return; }
    if (kind === 'page') {
      const hero = (content.heroVariants || []).find(item => item.active);
      if (hero) container.append(heroBlock(hero, helpers));
      container.append(node('h3', content.title, 'preview-title'), node('p', content.description, 'preview-description'));
    }
    const body = node('div', undefined, 'preview-body');
    helpers.content(body, kind, content);
    container.append(body);
  }
  function heroBlock(hero, helpers) {
    const stage = node('div', undefined, 'panel-hero'); stage.dataset.heroId = hero.id; stage.dataset.align = hero.desktopAlign;
    const picture = helpers.picture(hero);
    if (picture) { const image = node('img', undefined, 'panel-hero-image'); image.src = picture; image.alt = ''; stage.append(image); }
    const overlay = node('div', undefined, 'panel-hero-overlay'); overlay.style.opacity = String(Math.max(0, Math.min(1, hero.overlayOpacity)));
    stage.append(overlay);
    const text = node('div', undefined, 'panel-hero-text');
    const artwork = helpers.artwork(hero);
    if (artwork) { const art = node('img', undefined, 'panel-hero-artwork'); art.src = artwork; art.alt = ''; text.append(art); }
    text.append(node('h3', hero.headline), node('p', hero.description));
    const buttons = helpers.buttons(hero) || {};
    const actions = node('div', undefined, 'panel-hero-actions');
    for (const key of ['primary', 'secondary']) if (buttons[key]?.label) actions.append(node('span', buttons[key].label, `panel-hero-button ${key}`));
    if (actions.children.length) text.append(actions);
    stage.append(text);
    return stage;
  }

  window.WebsitePageScreen = { filterHeroes, heroLimits, tabsFor, renderTabs, renderHeroes, setLocked, renderPreview, heroNotes };
})();
