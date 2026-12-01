/* Bounded website editor. Existing dashboard auth may supply ServerAPI; the
 * explicit local harness supplies same-origin CSRF protection instead. */
(function () {
  'use strict';
  const byId = id => document.getElementById(id);
  const state = { history: [], pendingRollback: null, entities: [], detail: null, publication: null, selected: null, dirty: false, busy: false, pending: null, recovering: false, media: [], library: [], libraryMedia: [], artwork: [], libraryDetail: null, libraryDirty: false, libraryNew: null, libraryRevision: null, previewHeroes: [], previewDefaults: null, scope: 'page', tab: null, tabs: [], pickerMode: null };
  const form = byId('draft-form');
  const dialog = byId('publish-confirmation');
  const clone = value => JSON.parse(JSON.stringify(value));

  function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
  }
  function message(text) { byId('status').textContent = text; }
  function clearError() { byId('error').hidden = true; byId('error').textContent = ''; }
  function showError(error) {
    const messages = {
      400: 'Some fields could not be accepted. Check the content and try again.',
      401: 'Your staff session is no longer available. Sign in through the dashboard before continuing.',
      403: 'Only dashboard admins can change the website. Your account is not permitted to make this change.',
      404: 'This page or revision is no longer available. Go back to the page list and open it again.',
      409: 'Another revision or publication changed first. Your input is still here. Review the latest version before saving or publishing again.',
      422: 'The selected content did not pass publication validation. Check the fields and media references before trying again.',
      503: 'The publishing service is temporarily unavailable. Your input is still here.',
    };
    byId('error').textContent = error.officers?.length ? `Publishing is stopped. The application provider is Blink, and these loan officers have no Blink address: ${error.officers.join(', ')}. Add their addresses in the loan officer profiles, save and publish those profiles, or choose the website application, then publish again.` : error.message === 'website_publication_already_current' ? 'That publication is already the live website.' : messages[error.status] || 'The result could not be confirmed. Your input is still here. Check the result before trying again.';
    if (state.recovering) byId('error').textContent += ' Retry this publication before editing or choosing another revision.';
    byId('error').hidden = false;
  }
  function updateControls() {
    const hasDetail = !!state.detail;
    const locked = state.busy || state.recovering;
    byId('draft-fields').disabled = locked || !hasDetail;
    byId('save-draft').disabled = locked || !hasDetail;
    byId('back-home').disabled = locked;
    byId('page-picker').disabled = locked || !state.entities.length;
    byId('review-publish').textContent = state.recovering ? 'Retry publication' : 'Publish';
    const live = !!state.selected && state.selected.revisionId === state.detail?.published?.revisionId;
    byId('review-publish').disabled = state.busy || !state.selected || (live && !state.dirty && !state.recovering);
    byId('confirm-publish').disabled = state.busy || !state.pending;
    byId('cancel-publish').disabled = state.busy;
    byId('publish-note').textContent = state.recovering ? 'A publication is waiting to be retried. Retry it before you edit.' : !state.selected ? '' : state.dirty ? 'Publish saves your text changes first.' : live ? 'Nothing to publish: this draft is already live.' : '';
    byId('preview-note').hidden = !state.dirty;
    const status = !hasDetail ? 'Loading' : state.dirty ? 'Unsaved changes' : state.detail.published?.revisionId === state.detail.latest.revisionId ? 'Published' : 'Draft not published';
    byId('draft-state').textContent = status; byId('draft-state').classList.toggle('badge-draft', status !== 'Published' && hasDetail);
    window.WebsitePageScreen.setLocked(byId('tab-heroes'), locked);
    const creating = !!state.libraryNew;
    const libraryLocked = state.busy || state.recovering || (!state.libraryDetail && !creating);
    byId('library-fields').disabled = libraryLocked;
    for (const id of ['save-library-hero', 'reload-library-hero', 'library-revision-picker', 'preview-library-hero', 'preview-new-hero', 'cancel-new-hero']) byId(id).disabled = libraryLocked;
    byId('new-library-hero').disabled = state.busy || state.recovering;
    byId('save-library-hero').textContent = creating ? 'Create hero' : 'Save library revision';
    for (const id of ['reload-library-hero']) byId(id).hidden = creating;
    for (const id of ['preview-new-hero', 'cancel-new-hero', 'library-source']) byId(id).hidden = !creating;
    byId('library-saved-review').hidden = creating;
    for (const card of document.querySelectorAll('.library-card')) card.disabled = state.busy || state.recovering;
    byId('library-draft-state').textContent = creating ? 'Not created yet' : state.libraryDirty ? 'Unsaved changes' : state.libraryDetail ? 'Saved version loaded' : 'Not loaded';
    byId('preview-page-revision').disabled = state.busy || !state.selected;
    for (const button of document.querySelectorAll('[data-rollback]')) button.disabled = state.busy || state.recovering;
    byId('confirm-rollback').disabled = state.busy || !state.pendingRollback;
    byId('cancel-rollback').disabled = state.busy;
    byId('content-import').hidden = state.detail?.entity.kind !== 'page' || !state.detail?.hasContentImport || state.tab !== 'text';
    byId('load-website-copy').hidden = byId('content-import').hidden;
    byId('load-website-copy').disabled = state.busy || state.recovering;
  }
  async function task(operation) {
    if (state.busy) return;
    clearError(); state.busy = true; updateControls();
    try { await operation(); } catch (error) { showError(error); }
    finally { state.busy = false; updateControls(); }
  }
  async function request(path, options = {}) {
    const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) };
    const optionsWithHeaders = { ...options, headers, cache: 'no-store' };
    const api = window.API && typeof window.API.request === 'function' ? window.API : window.ServerAPI;
    if (api && typeof api.request === 'function') return api.request(`/website-cms${path}`, optionsWithHeaders);
    const csrf = document.querySelector('meta[name="website-cms-csrf"]')?.content;
    if (!csrf) { const error = new Error('local_session_missing'); error.status = 403; throw error; }
    headers['X-CSRF-Token'] = csrf;
    const response = await fetch(`/api/website-cms${path}`, { ...optionsWithHeaders, credentials: 'same-origin' });
    if (!response.ok) {
      const error = new Error('website_request_failed'); error.status = response.status;
      try { const body = await response.json(); if (Array.isArray(body.officers)) error.officers = body.officers.filter(name => typeof name === 'string').slice(0, 50); if (typeof body.error === 'string') error.message = body.error; } catch { /* No readable body. */ }
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }
  function field(labelText, id, value, options = {}) {
    const wrapper = node('div', undefined, 'cms-field');
    const label = node('label', labelText);
    label.htmlFor = id;
    let input;
    if (options.choices) {
      input = node('select');
      for (const choice of options.choices) {
        const option = node('option', choice.label ?? choice);
        option.value = choice.value ?? choice; input.append(option);
      }
    } else input = node(options.multiline ? 'textarea' : 'input');
    input.id = id;
    if (options.multiline) input.rows = 3;
    if (!options.choices) {
      if (!options.multiline) input.type = options.number ? 'number' : 'text';
      if (options.number) { input.min = '0'; input.max = '1'; input.step = 'any'; }
      else input.maxLength = options.maxLength || 10000;
      input.required = !options.optional;
    }
    input.value = String(value ?? '');
    wrapper.append(label, input);
    return wrapper;
  }
  const entityKey = entity => entity.kind === 'page' ? entity.id : JSON.stringify([entity.kind, entity.id]);
  const contentTitle = (content, kind) => kind === 'site' ? 'Company contact details' : kind === 'officer' ? content.name : content.path === '/' ? 'Homepage' : content.title;
  let contentEditor;
  function mediaLabel(media) {
    return media.kind === 'video' ? `Video — ${media.name}` : `Image — ${media.desktopAsset}`;
  }
  const pagePath = (content, kind) => kind === 'page' ? content.path : kind === 'officer' ? `/loan-officers/${content.slug}` : '/contact';
  function renderEditor() {
    const content = state.detail.latest.content;
    const kind = state.detail.entity.kind;
    const isPage = kind === 'page';
    byId('editor-title').textContent = contentTitle(content, kind);
    byId('editor-address').textContent = pagePath(content, kind);
    byId('page-title').disabled = !isPage;
    byId('page-description').disabled = !isPage;
    contentEditor = window.WebsiteContentFields.create(byId('section-fields'), kind, content, { photoAssets: state.detail.photoAssets, entities: state.entities });
    byId('section-fields').classList.toggle('flat', !isPage);
    state.tabs = isPage ? window.WebsitePageScreen.tabsFor(content) : [];
    if (!state.tabs.some(tab => tab.id === state.tab)) state.tab = state.tabs[0]?.id ?? null;
    if (isPage) { byId('page-title').value = content.title; byId('page-description').value = content.description; }
    renderHeroTab(); showTab();
  }
  // Only the parts of the open page that the tab names are visible. Sections and FAQs share one list of fields.
  function showTab() {
    const isPage = state.detail?.entity.kind === 'page';
    byId('page-tabs').hidden = !isPage;
    window.WebsitePageScreen.renderTabs(byId('page-tabs'), state.tabs, state.tab, selectTab);
    byId('tab-heroes').hidden = !isPage || state.tab !== 'heroes';
    byId('draft-form').hidden = isPage && state.tab === 'heroes';
    byId('page-only-fields').hidden = !isPage || state.tab !== 'text';
    byId('section-fields').hidden = isPage && !['sections', 'faqs'].includes(state.tab);
    const shown = [];
    for (const details of byId('section-fields').querySelectorAll('details[data-section-type]')) {
      details.hidden = isPage && (state.tab === 'faqs') !== (details.dataset.sectionType === 'faq');
      if (!details.hidden) shown.push(details);
    }
    if (shown.length === 1) shown[0].open = true;
    updateControls();
  }
  function selectTab(id) { state.tab = id; showTab(); }
  // A required field in a hidden tab or a closed section cannot show its message. Go to it first.
  function validateForm() {
    const bad = form.querySelector(':invalid');
    if (bad) {
      const details = bad.closest('details[data-section-type]');
      if (details) { state.tab = details.dataset.sectionType === 'faq' ? 'faqs' : 'sections'; showTab(); details.open = true; } else if (bad.closest('#page-only-fields')) { state.tab = 'text'; showTab(); }
    }
    return form.reportValidity();
  }
  // Text only: heroes are selected from the library and saved by their own actions, so they pass through unchanged.
  function readEditor() {
    const content = contentEditor.read();
    if (state.detail.entity.kind !== 'page') return content;
    content.title = byId('page-title').value;
    content.description = byId('page-description').value;
    return content;
  }
  function canon(value) {
    if (Array.isArray(value)) return value.map(canon);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canon(value[key])]));
    return value;
  }
  const sameDesign = (hero, design) => { const strip = ({ id, active, ...rest }) => JSON.stringify(canon(rest)); return strip(hero) === strip(design); };
  // The library name shows when the hero is still identical to a design of the library; otherwise its headline shows.
  function heroName(hero) { return state.library.find(entry => sameDesign(hero, entry.content.hero))?.content.name || ''; }
  function heroLimits() { const content = state.detail.latest.content; return window.WebsitePageScreen.heroLimits(content.template, content.path); }
  function renderHeroTab() {
    const host = byId('tab-heroes');
    if (!state.detail || state.detail.entity.kind !== 'page') { host.replaceChildren(); return; }
    const heroes = state.detail.latest.content.heroVariants.map(hero => ({ id: hero.id, active: hero.active, headline: hero.headline, name: heroName(hero), picture: posterFor(hero), artwork: artworkFor(hero) }));
    window.WebsitePageScreen.renderHeroes(host, { heroes, limits: heroLimits(), libraryCount: state.library.length, recovering: state.recovering, requireActive: state.detail.latest.content.template === 'home' && state.detail.latest.content.path === '/' }, { toggle: toggleHero, change: id => openPicker({ kind: 'change', slotId: id }), remove: removeHero, add: () => openPicker({ kind: 'add' }) });
    updateControls();
  }
  // The short summary the publish confirmation shows.
  function renderRevision(target, revision) {
    target.replaceChildren();
    if (!revision?.content) return;
    const content = revision.content;
    if (state.detail.entity.kind !== 'page') { window.WebsiteContentFields.preview(target, state.detail.entity.kind, content); return; }
    const active = content.heroVariants.filter(hero => hero.active).length;
    target.append(node('h3', content.title), node('p', content.description), node('p', `${active} active ${active === 1 ? 'hero' : 'heroes'}`, 'muted'));
  }
  // The right-hand preview: the saved draft drawn in HTML.
  function renderPagePreview(content = state.selected?.content) {
    window.WebsitePageScreen.renderPreview(byId('page-preview'), state.detail.entity.kind, content, {
      picture: posterFor, artwork: artworkFor, content: window.WebsiteContentFields.preview,
      buttons: hero => { const defaults = pageDefaultButtons(content, state.detail.previewDefaults); return { primary: hero.primary || defaults.primary, secondary: hero.secondary || defaults.secondary }; },
    });
  }
  function renderRevisions(selectedId) {
    const revisions = [...state.detail.revisions];
    if (state.detail.published && !revisions.some(revision => revision.revisionId === state.detail.published?.revisionId)) revisions.push(state.detail.published);
    // The newest saved draft, or the revision a waiting publication names.
    state.selected = revisions.find(revision => revision.revisionId === selectedId) || revisions.find(revision => revision.revisionId === state.detail.latest.revisionId) || revisions[0];
    renderPagePreview(); updateControls();
  }
  async function loadPage(entity, selectedId) {
    const detail = await request(`/entities/${entity.kind}/${encodeURIComponent(entity.id)}`);
    state.detail = detail; state.publication = detail.publication; state.dirty = false;
    byId('page-picker').value = entityKey(entity); renderEditor(); renderRevisions(selectedId); renderPublishedLink();
  }
  function renderEntityPicker(selectedKey) {
    const picker = byId('page-picker'); picker.replaceChildren();
    // The picker lists the loan officers; pages and company details have none.
    for (const entity of state.entities.filter(item => item.kind === state.scope)) { const option = node('option', `${entity.kind === 'page' ? entity.path : entity.kind === 'officer' ? 'Officer' : 'Company'} — ${entity.title}${entity.publishedRevisionId ? '' : ' · Not published'}`); option.value = entityKey(entity); picker.append(option); }
    if (selectedKey) picker.value = selectedKey;
    // Only the loan officer part has a picker. A page or the company details show one item.
    byId('page-picker-wrap').hidden = state.scope !== 'officer';
  }
  async function refreshEntitySummaries() {
    const result = await request('/entities?kind=all');
    state.entities = result.entities.filter(entity => ['page', 'site', 'officer'].includes(entity.kind));
    renderEntityPicker(state.detail ? entityKey(state.detail.entity) : undefined); renderHome();
    // Only refresh profile-reference choices. Keep unsaved fields and editor base.
    contentEditor?.updateEntities(state.entities);
  }
  function actorWhen(item) {
    const when = item.at ? new Date(item.at) : null;
    const text = when && !Number.isNaN(when.getTime()) ? when.toLocaleString() : 'time unknown';
    return `${item.actorName || 'Unknown user'}, ${text}`;
  }
  function renderHistory() {
    const list = byId('history-list'); list.replaceChildren();
    byId('history-empty').hidden = state.history.length > 0;
    for (const item of state.history) {
      const entry = node('li');
      const kind = item.kind === 'rollback' ? 'Rolled back to' : item.kind === 'initial' ? 'First release' : 'Published';
      entry.append(node('strong', `${item.isCurrent ? 'Live now · ' : ''}${kind}`), node('span', item.publicationId), node('span', actorWhen(item), 'muted'));
      if (!item.isCurrent) {
        const button = node('button', 'Roll back to this publication', 'button secondary'); button.type = 'button'; button.dataset.rollback = item.publicationId;
        button.addEventListener('click', () => openRollback(item));
        entry.append(button);
      }
      list.append(entry);
    }
    updateControls();
  }
  async function loadHistory() {
    try { const result = await request('/publications'); state.history = result.publications || []; }
    catch { state.history = []; }
    renderHistory();
  }
  function openRollback(item) {
    if (state.busy || !state.publication) return;
    // Keep this request after an ambiguous failure, so a retry can reconcile with the first attempt.
    if (state.pendingRollback?.publicationId !== item.publicationId) state.pendingRollback = { publicationId: item.publicationId, requestId: `rollback-${crypto.randomUUID()}`, expectedGeneration: state.publication.generation };
    byId('rollback-note').textContent = `The website will show publication ${item.publicationId} again (${item.kind === 'rollback' ? 'rolled back to' : item.kind === 'initial' ? 'first release' : 'published'} by ${actorWhen(item)}), with all of its content: page text, loan officers, and the application provider. Visitors see it after the website's next check, usually within a minute. Nothing is deleted. Your drafts do not change, and you can publish again afterwards. This action is recorded with your name and the time.`;
    updateControls(); byId('rollback-confirmation').showModal();
  }
  async function loadEntities(id, selectedId) {
    const result = await request('/entities?kind=all');
    state.entities = result.entities.filter(entity => ['page', 'site', 'officer'].includes(entity.kind));
    state.publication = result.publication;
    if (result.pendingPublication) {
      state.pending = clone(result.pendingPublication); state.recovering = true;
      id = entityKey(state.pending.selections[0]); selectedId = state.pending.selections[0].revisionId;
    } else if (state.recovering) { state.pending = null; state.recovering = false; }
    const selected = state.entities.find(entity => entityKey(entity) === id) || state.entities.find(entity => entity.path === '/') || state.entities[0];
    if (selected) state.scope = selected.kind;
    renderEntityPicker(id); renderHome();
    if (!selected) { state.detail = null; state.selected = null; message('No editable website pages are available.'); return; }
    await loadPage(selected, selectedId);
  }
  // Dashboard mode: CONFIG.website.origin is the public website, which serves hero media
  // and the published pages. The local review harness sets WEBSITE_CMS_PREVIEW_URL instead.
  function websiteOrigin() {
    try {
      const origin = new URL(window.CONFIG?.website?.origin);
      return ['http:', 'https:'].includes(origin.protocol) ? origin : null;
    } catch { return null; }
  }
  function mediaUrl(path) {
    const origin = websiteOrigin();
    return path && origin ? new URL(path, origin).href : path;
  }
  function renderPublishedLink() {
    const link = byId('open-published-content'); link.hidden = true;
    if (!state.detail) return;
    const content = state.detail.latest.content; const kind = state.detail.entity.kind;
    const path = kind === 'page' ? content.path : kind === 'officer' ? `/loan-officers/${content.slug}` : '/contact';
    try {
      if (window.WEBSITE_CMS_PREVIEW_URL) {
        const origin = new URL(window.WEBSITE_CMS_PREVIEW_URL);
        if (!['http:', 'https:'].includes(origin.protocol)) return;
        link.href = new URL(`/preview/content${path === '/' ? '' : path}`, origin).href;
      } else {
        const origin = websiteOrigin();
        if (!origin) return;
        link.href = new URL(path, origin).href;
      }
      link.hidden = false;
    } catch { /* An explicit website origin is required. */ }
  }
  function mayDiscard() { return !state.dirty || window.confirm('Discard the unsaved form changes and load the latest saved version?'); }

  function assetPath(path) {
    return typeof path === 'string' && /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp|avif|svg|mp4)$/.test(path) ? mediaUrl(path) : '';
  }
  function posterFor(hero) {
    return hero.media.kind === 'video' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(hero.media.name)
      ? mediaUrl(`/heroes/${hero.media.name}/poster.jpg`) : assetPath(hero.media.desktopAsset);
  }
  function artworkFor(hero) {
    return assetPath(hero.artworkAsset) || (!hero.artworkAsset && hero.media.kind === 'video' && hero.media.name === 'christmas-gifts' ? mediaUrl('/brand/msfg-holiday-triangle.svg') : '');
  }
  function libraryRevisions(detail) {
    const revisions = [...(detail.revisions || [])];
    if (!revisions.some(item => item.revisionId === detail.latest.revisionId)) revisions.unshift(detail.latest);
    return revisions;
  }
  function libraryCard(entry) {
    const card = node('button', undefined, 'library-card'); card.type = 'button'; card.dataset.libraryHero = entry.id;
    const visual = node('span', undefined, 'library-card-image');
    const poster = node('img'); poster.src = posterFor(entry.content.hero); poster.alt = ''; poster.loading = 'lazy'; poster.width = 640; poster.height = 360;
    visual.append(poster);
    const artPath = artworkFor(entry.content.hero);
    if (artPath) { const art = node('img', undefined, 'library-card-artwork'); art.src = artPath; art.alt = ''; art.loading = 'lazy'; visual.append(art); }
    const caption = node('span', undefined, 'library-card-caption'); caption.append(node('strong', entry.content.name), node('span', entry.content.category));
    card.append(visual, caption);
    return card;
  }
  function renderLibraryCards() {
    const query = byId('library-search').value.trim().toLowerCase();
    const category = byId('library-category').value;
    const filtered = state.library.filter(entry => (!category || entry.content.category === category) && `${entry.content.name} ${entry.content.category} ${entry.content.hero.headline}`.toLowerCase().includes(query));
    const cards = byId('library-cards'); cards.replaceChildren();
    byId('library-count').textContent = `${filtered.length} of ${state.library.length} designs`;
    byId('library-empty').hidden = filtered.length > 0;
    for (const entry of filtered) {
      const card = libraryCard(entry);
      card.setAttribute('aria-pressed', String(!state.libraryNew && state.libraryDetail?.id === entry.id));
      card.addEventListener('click', () => {
        if (!mayDiscardLibrary()) return;
        task(async () => {
          await loadLibraryHero(entry.id);
          byId('library-editor').focus({ preventScroll: true });
          byId('library-editor').scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        });
      });
      cards.append(card);
    }
    updateControls();
  }
  function destinationChoices(current) {
    const paths = new Set(['/buy', '/refinance', '/veterans', '/reverse', '/investment', '/home-equity', '/loan-officers', '/contact', '/apply/buy']);
    for (const entry of state.library) for (const key of ['primary', 'secondary']) if (entry.content.hero[key]?.href) paths.add(entry.content.hero[key].href);
    if (current) paths.add(current);
    return [{ value: '', label: 'Use page default' }, ...[...paths].map(path => ({ value: path, label: path === '/apply/buy' ? 'Application — /apply/buy' : path }))];
  }
  // The detail the form shows: a new hero's draft while one is being made, otherwise the loaded library hero.
  const libraryShown = () => state.libraryNew ? state.libraryNew.draft : state.libraryDetail;
  function renderLibraryEditor() {
    const detail = libraryShown(); if (!detail) return;
    const creating = !!state.libraryNew;
    const content = detail.latest.content; const hero = content.hero;
    byId('library-editor-title').textContent = creating ? 'New hero' : content.name;
    byId('library-base-revision').textContent = creating ? '' : `Editing latest library revision ${detail.latest.revisionId}`;
    byId('library-create-note').hidden = true; byId('library-create-note').textContent = '';
    const inputs = byId('library-inputs'); inputs.replaceChildren();
    const wide = wrapper => { wrapper.classList.add('wide'); return wrapper; };
    // A new hero takes one of the themes the library has; an existing design keeps its free theme text.
    const theme = creating ? field('Theme', 'library-category-name', content.category, { choices: [{ value: '', label: 'Choose a theme' }, ...window.WebsiteLibraryScreen.themes(state.library)] }) : field('Theme', 'library-category-name', content.category, { maxLength: 60 });
    inputs.append(field('Name', 'library-name', content.name, { maxLength: creating ? window.WebsiteLibraryScreen.MAX_NAME : 120 }), theme);
    inputs.append(wide(field('Headline', 'library-headline', hero.headline, { maxLength: 140 })), wide(field('Description', 'library-description', hero.description, { multiline: true, maxLength: 420 })));
    inputs.append(field('Triangle artwork', 'library-artwork', hero.artworkAsset || '', { choices: [{ value: '', label: 'None (legacy default)' }, ...state.artwork.map(art => ({ value: art.path, label: art.label }))] }));
    inputs.append(field('Background', 'library-media', state.libraryMedia.findIndex(media => JSON.stringify(media) === JSON.stringify(hero.media)), { choices: state.libraryMedia.map((media, index) => ({ value: String(index), label: mediaLabel(media) })) }));
    const details = node('details', undefined, 'library-layout wide'); details.append(node('summary', 'Layout & buttons'));
    const grid = node('div', undefined, 'library-layout-grid');
    for (const [key, label] of [['desktopAlign', 'Desktop alignment'], ['mobileAlign', 'Mobile alignment']]) grid.append(field(label, `library-${key}`, hero[key], { choices: ['left', 'center', 'right'] }));
    grid.append(field('Overlay darkness (0 to 1)', 'library-overlayOpacity', hero.overlayOpacity, { number: true }));
    for (const [key, label] of [['primary', 'Primary'], ['secondary', 'Secondary']]) {
      grid.append(field(`${label} button label`, `library-${key}-label`, hero[key]?.label || '', { maxLength: 80, optional: true }), field(`${label} button destination`, `library-${key}-href`, hero[key]?.href || '', { choices: destinationChoices(hero[key]?.href) }));
    }
    details.append(grid, node('p', '“Use page default” takes the button label and destination from the page. It does not hide the button.', 'muted'));
    inputs.append(details);
    const picker = byId('library-revision-picker'); picker.replaceChildren();
    if (!creating) {
      for (const revision of libraryRevisions(detail)) { const option = node('option', `${revision.revisionId}${revision.revisionId === detail.latest.revisionId ? ' · Latest' : ' · Saved'}`); option.value = revision.revisionId; picker.append(option); }
      picker.value = detail.latest.revisionId; state.libraryRevision = detail.latest;
    }
    state.libraryDirty = false;
    updateControls();
  }
  // New hero: the source row, the draft and the form. `kind` is 'blank' or 'copy' (then `entry` is the library hero copied).
  function startNewHero(kind, entry) {
    const screen = window.WebsiteLibraryScreen;
    const themes = screen.themes(state.library);
    const filter = byId('library-category').value;
    const content = kind === 'copy' ? screen.copyContent(entry) : screen.blankContent(state.libraryMedia, filter || themes[0]);
    if (!content) { byId('library-status').textContent = 'The library has no backgrounds, so a blank hero cannot start.'; return; }
    state.libraryNew = { source: kind === 'copy' ? { kind, name: entry.content.name } : { kind }, draft: { latest: { revisionId: '', content }, revisions: [] } };
    renderNewSource(); renderLibraryCards(); renderLibraryEditor();
    byId('library-status').textContent = 'Not created yet. The hero joins the library when you choose Create hero.';
    byId('library-editor').scrollIntoView({ block: 'nearest', behavior: 'instant' }); byId('library-name').focus();
  }
  function renderNewSource() {
    if (!state.libraryNew) return;
    window.WebsiteLibraryScreen.renderSource(byId('library-source'), state.libraryNew.source, {
      chooseExisting: () => { if (mayDiscardLibrary()) openPicker({ kind: 'copy' }); },
      chooseBlank: () => { if (mayDiscardLibrary()) startNewHero('blank'); },
    }, state.libraryMedia.length > 0);
  }
  function showCreateNote() {
    if (!state.libraryNew) return '';
    const note = window.WebsiteLibraryScreen.problem(readLibraryEditor(), state.library);
    byId('library-create-note').hidden = !note; byId('library-create-note').textContent = note;
    return note;
  }
  function readLibraryEditor() {
    const content = clone(libraryShown().latest.content); const hero = content.hero;
    content.name = byId('library-name').value; content.category = byId('library-category-name').value;
    for (const key of ['headline', 'description', 'desktopAlign', 'mobileAlign']) hero[key] = byId(`library-${key}`).value;
    hero.overlayOpacity = Number(byId('library-overlayOpacity').value);
    hero.media = clone(state.libraryMedia[Number(byId('library-media').value)]);
    if (byId('library-artwork').value) hero.artworkAsset = byId('library-artwork').value; else delete hero.artworkAsset;
    for (const key of ['primary', 'secondary']) {
      const href = byId(`library-${key}-href`).value;
      if (href) hero[key] = { label: byId(`library-${key}-label`).value, href }; else delete hero[key];
    }
    return content;
  }
  async function loadLibraryHero(id) {
    const detail = await request(`/hero-library/${encodeURIComponent(id)}`);
    state.libraryDetail = detail; state.libraryNew = null;
    const entry = state.library.find(item => item.id === id);
    if (entry) { entry.content = clone(detail.latest.content); entry.revisionId = detail.latest.revisionId; }
    renderLibraryEditor(); renderLibraryCards();
    byId('library-status').textContent = 'Latest shared library revision loaded. Existing page assignments are unchanged.';
  }
  async function loadLibrary(selectId) {
    let result;
    try { result = await request('/hero-library'); }
    catch (error) {
      if (error.status !== 404) throw error;
      byId('library-unavailable').hidden = false; byId('library-workspace').hidden = true;
      byId('library-count').textContent = 'Not configured'; return;
    }
    state.library = result.heroes || []; state.libraryMedia = result.media || []; state.artwork = result.artwork || [];
    byId('library-workspace').hidden = !state.library.length; byId('library-unavailable').hidden = !!state.library.length;
    byId('new-library-hero').hidden = !state.library.length;
    const category = byId('library-category'); const previous = category.value; category.replaceChildren();
    const all = node('option', 'All themes'); all.value = ''; category.append(all);
    for (const value of [...new Set(state.library.map(entry => entry.content.category))].sort()) { const option = node('option', value); option.value = value; category.append(option); }
    category.value = [...category.options].some(option => option.value === previous) ? previous : '';
    if (state.library.length) await loadLibraryHero(state.library.find(entry => entry.id === (selectId || state.libraryDetail?.id))?.id || state.library[0].id);
    else renderLibraryCards();
    if (state.detail && !state.dirty) renderEditor(); else if (state.detail) renderHeroTab();
  }
  function mayDiscardLibrary() { return !state.libraryDirty || window.confirm('Discard the unsaved library changes and load the saved design?'); }
  // The hero picker: one click chooses a library hero. It reads the list again, so a page always gets the newest revision.
  async function refreshLibraryList() {
    const result = await request('/hero-library');
    state.library = result.heroes || [];
  }
  function renderPicker() {
    const query = byId('picker-search').value.trim().toLowerCase();
    const category = byId('picker-category').value;
    const filtered = window.WebsitePageScreen.filterHeroes(state.library, query, category);
    const cards = byId('hero-picker-cards'); cards.replaceChildren();
    byId('hero-picker-empty').hidden = filtered.length > 0;
    const slot = state.pickerMode?.kind === 'change' ? slotOf(state.pickerMode.slotId) : null;
    for (const entry of filtered) {
      const card = pickerTile(entry, !!slot && sameDesign(slot, entry.content.hero));
      card.addEventListener('click', () => { byId('hero-picker').close(); chooseHero(entry); });
      cards.append(card);
    }
    updateControls();
  }
  // A compact tile: the picture with the hero's headline over it, then name and theme. The hero now in the slot is marked.
  function pickerTile(entry, current) {
    const card = libraryCard(entry); card.classList.add('picker-tile');
    card.querySelector('.library-card-image').append(node('span', entry.content.hero.headline, 'picker-headline'));
    if (current) { card.classList.add('is-current'); card.setAttribute('aria-current', 'true'); card.querySelector('.library-card-caption').append(node('span', 'In this slot now', 'picker-current')); }
    return card;
  }
  // Enter in the search field chooses the first result. Arrow keys move between the search field and the tiles.
  byId('picker-search').addEventListener('keydown', event => {
    const tiles = [...byId('hero-picker-cards').querySelectorAll('.picker-tile')];
    // A search field clears itself on Escape; here Escape closes the list.
    if (event.key === 'Escape') { event.preventDefault(); byId('hero-picker').close(); } else if (event.key === 'Enter') { event.preventDefault(); tiles[0]?.click(); } else if (event.key === 'ArrowDown') { event.preventDefault(); tiles[0]?.focus(); }
  });
  byId('hero-picker-cards').addEventListener('keydown', event => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(event.key in keys)) return;
    const tiles = [...byId('hero-picker-cards').querySelectorAll('.picker-tile')]; const at = tiles.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    if (at + keys[event.key] < 0) byId('picker-search').focus(); else tiles[Math.min(tiles.length - 1, at + keys[event.key])].focus();
  });
  function openPicker(mode) {
    if (state.busy || state.recovering) return;
    task(async () => {
      await refreshLibraryList();
      state.pickerMode = mode;
      byId('hero-picker-title').textContent = { add: 'Add a hero', copy: 'Start from a hero' }[mode.kind] || 'Change this hero';
      const category = byId('picker-category'); category.replaceChildren();
      const all = node('option', 'All themes'); all.value = ''; category.append(all);
      for (const value of [...new Set(state.library.map(entry => entry.content.category))].sort()) { const option = node('option', value); option.value = value; category.append(option); }
      byId('picker-search').value = '';
      renderPicker(); byId('hero-picker').showModal(); byId('picker-search').focus();
    });
  }
  byId('picker-search').addEventListener('input', renderPicker);
  byId('picker-category').addEventListener('change', renderPicker);

  let stopVisualPreview = () => {};
  function pageDefaultButtons(page, supplied) {
    // Match PublishedHomepageView, DivisionPage and ProductPage. The homepage
    // application link comes from the authenticated publication projection.
    if (page.path === '/') return { primary: supplied?.primary, secondary: supplied?.secondary || { label: 'Explore Loan Options', href: '#services' } };
    const divisionPrimary = {
      '/veterans': 'Explore My VA Loan Options',
      '/reverse': 'Talk to a Reverse Mortgage Specialist',
      '/investment': 'Discuss My Investment Plans',
      '/home-equity': 'Explore My Home Equity Options',
    };
    if (divisionPrimary[page.path]) return { primary: { label: divisionPrimary[page.path], href: '/loan-officers' }, secondary: { label: 'Explore the Options', href: '#options' } };
    if (page.path === '/buy') return { primary: { label: 'Start My Application', href: '/apply/buy' }, secondary: { label: 'Explore Loan Options', href: '#options' } };
    if (page.path === '/refinance') return { primary: { label: 'Start My Refinance Application', href: 'Refinance application entry — verification pending' }, secondary: { label: 'Explore Loan Options', href: '#options' } };
    return supplied || {};
  }
  function renderVisualHero() {
    stopVisualPreview();
    const stage = byId('hero-preview-stage'); stage.replaceChildren(); byId('hero-preview-action').textContent = '';
    const hero = state.previewHeroes[Number(byId('hero-preview-slot').value)];
    if (!hero) { stage.append(node('p', 'This saved revision has no hero slots.')); return; }
    stage.dataset.heroId = hero.id;
    stage.dataset.desktopAlign = hero.desktopAlign; stage.dataset.mobileAlign = hero.mobileAlign;
    const poster = node('picture', undefined, 'hero-preview-poster');
    if (hero.media.kind === 'image' && assetPath(hero.media.mobileAsset)) { const source = node('source'); source.media = '(max-width: 768px)'; source.srcset = assetPath(hero.media.mobileAsset); poster.append(source); }
    const image = node('img'); image.src = posterFor(hero); image.alt = ''; poster.append(image); stage.append(poster);
    const overlay = node('div', undefined, 'hero-preview-overlay'); overlay.style.opacity = String(Math.max(0, Math.min(1, hero.overlayOpacity))); stage.append(overlay);
    const content = node('div', undefined, 'hero-preview-content'); const artwork = artworkFor(hero);
    if (artwork) { const art = node('img', undefined, 'hero-preview-artwork'); art.src = artwork; art.alt = ''; content.append(art); }
    content.append(node('h3', hero.headline), node('p', hero.description));
    const actions = node('div', undefined, 'hero-preview-actions');
    let unknownDefault = false;
    for (const key of ['primary', 'secondary']) {
      const link = hero[key] || state.previewDefaults?.[key];
      const label = link?.label || `Page default ${key} button`;
      const button = node('button', label, `button ${key === 'secondary' ? 'secondary' : ''}${link ? '' : ' hero-preview-inherited'}`);
      button.type = 'button'; button.dataset.previewButton = key;
      if (!link) unknownDefault = true;
      button.addEventListener('click', () => { byId('hero-preview-action').textContent = link ? `Preview only. Planned destination: ${link.href}` : 'The assigned page supplies this button’s label and destination. Review the saved page after assignment to see the actual button.'; });
      actions.append(button);
    }
    byId('hero-preview-default-note').hidden = !unknownDefault;
    byId('hero-preview-default-note').textContent = state.previewDefaults ? 'This page’s default button could not be resolved in this review. The placeholder does not mean the button is hidden.' : 'Page-default buttons are placeholders in library-only previews. The assigned page determines their labels and destinations; review the saved page after assignment.';
    content.append(actions); stage.append(content);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)'); const connection = navigator.connection;
    let video = null; let control = null; let userPaused = false; let disposed = false;
    const allowsMotion = () => !motion.matches && !connection?.saveData;
    function removeVideo() {
      if (video) { video.pause(); video.removeAttribute('src'); video.replaceChildren(); video.load(); video.remove(); video = null; }
      control?.remove(); control = null;
    }
    function playback() {
      if (!video) return;
      if (document.hidden || userPaused || !byId('hero-visual-preview').open) video.pause();
      else video.play().catch(() => { if (!disposed && control) control.textContent = 'Play background video'; });
    }
    function preference() {
      if (!allowsMotion()) { removeVideo(); return; }
      if (video || hero.media.kind !== 'video' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(hero.media.name)) return;
      const base = mediaUrl(`/heroes/${hero.media.name}`);
      video = node('video', undefined, 'hero-preview-video'); video.muted = true; video.loop = true; video.playsInline = true; video.poster = `${base}/poster.jpg`; video.preload = 'auto'; video.setAttribute('aria-hidden', 'true'); video.tabIndex = -1;
      for (const [file, type, media] of [['720p.mp4', 'video/mp4', '(max-width: 768px)'], ['1080p-av1.mp4', 'video/mp4; codecs="av01.0.08M.08"'], ['1080p.mp4', 'video/mp4']]) { const source = node('source'); source.src = `${base}/${file}`; source.type = type; if (media) source.media = media; video.append(source); }
      control = node('button', 'Play background video', 'hero-preview-pause'); control.type = 'button';
      control.addEventListener('click', () => { userPaused = !video.paused; playback(); });
      video.addEventListener('playing', () => { if (video) video.style.opacity = '1'; if (control) control.textContent = 'Pause background video'; });
      video.addEventListener('pause', () => { if (control) control.textContent = 'Play background video'; });
      video.addEventListener('error', event => { if (event.target === video) removeVideo(); });
      stage.insertBefore(video, overlay); stage.append(control); playback();
    }
    motion.addEventListener('change', preference); connection?.addEventListener?.('change', preference); document.addEventListener('visibilitychange', playback);
    preference();
    stopVisualPreview = () => { disposed = true; motion.removeEventListener('change', preference); connection?.removeEventListener?.('change', preference); document.removeEventListener('visibilitychange', playback); removeVideo(); };
  }
  function openVisualPreview(title, revisionId, heroes, defaults = null, note = null) {
    byId('hero-preview-sections').replaceChildren();
    const visual = byId('hero-visual-preview'); state.previewHeroes = clone(heroes);
    state.previewDefaults = defaults;
    byId('hero-preview-title').textContent = title; byId('hero-preview-note').textContent = note || `Exact saved revision: ${revisionId}. Unsaved editor changes are not included.`;
    const picker = byId('hero-preview-slot'); picker.replaceChildren();
    heroes.forEach((hero, index) => { const option = node('option', `Hero ${index + 1} · ${hero.active ? 'Active' : 'Inactive'} · ${hero.headline}`); option.value = String(index); picker.append(option); });
    byId('hero-preview-slot-field').hidden = heroes.length < 2;
    visual.showModal(); renderVisualHero();
  }

  // The preview follows typing: it is drawn again from the form shortly after the last key.
  let previewTimer = 0;
  function livePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => { if (state.dirty && state.detail && !state.recovering) renderPagePreview(readEditor()); }, 150);
  }
  function markPageDirty() { state.dirty = true; updateControls(); livePreview(); }
  form.addEventListener('input', markPageDirty);
  form.addEventListener('change', markPageDirty);
  // One draft save: the text of the form becomes a new saved revision. Returns its id.
  async function saveDraft() {
    const content = readEditor(); const id = state.detail.entity.id; const baseRevisionId = state.detail.latest.revisionId;
    const result = await request(`/entities/${state.detail.entity.kind}/${encodeURIComponent(id)}/revisions`, { method: 'POST', body: JSON.stringify({ baseRevisionId, content }) });
    state.dirty = false; state.pending = null;
    return result.revisionId;
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (state.busy || state.recovering || !validateForm()) return;
    task(async () => {
      const revisionId = await saveDraft();
      message(`Draft saved as ${revisionId}. The published website has not changed.`);
      await loadEntities(entityKey(state.detail.entity), revisionId);
    });
  });
  // Hero actions save by themselves as a new draft. Unsaved text edits are saved first, never refused.
  // `run(base)` makes the hero change on top of revision `base` and answers { revisionId }.
  function heroAction(done, run, { textIncluded = false } = {}) {
    if (state.busy || state.recovering || !state.detail) return false;
    if (state.dirty && !validateForm()) return false;
    task(async () => {
      message('Saving the hero in a new draft…');
      const id = entityKey(state.detail.entity);
      let base = state.detail.latest.revisionId;
      if (state.dirty && !textIncluded) base = await saveDraft();
      let result;
      try { result = await run(base); }
      catch (error) {
        // The page changed on the server, or the change was refused: show what is saved now.
        // Text that is typed but not saved stays in the form.
        if (!state.dirty) { try { await loadEntities(id, undefined); } catch { /* The first error is the one to show. */ } }
        renderHeroTab();
        throw error;
      }
      state.dirty = false; state.pending = null;
      await loadEntities(id, result.revisionId);
      message(done);
    });
    return true;
  }
  const slotOf = id => state.detail.latest.content.heroVariants.find(hero => hero.id === id);
  const pagePost = (path, body) => request(`/entities/page/${encodeURIComponent(state.detail.entity.id)}/${path}`, { method: 'POST', body: JSON.stringify(body) });
  // Switch and Remove are plain page saves of the page's own content (text edits ride along in the same save).
  function changeSlots(change) {
    return base => {
      const content = state.dirty ? readEditor() : clone(state.detail.latest.content);
      change(content);
      return pagePost('revisions', { baseRevisionId: base, content });
    };
  }
  function toggleHero(id, active) {
    const started = heroAction(active ? 'Hero switched on in a new draft. The published website has not changed.' : 'Hero switched off in a new draft. The published website has not changed.', changeSlots(content => { content.heroVariants.find(hero => hero.id === id).active = active; }), { textIncluded: true });
    if (!started) renderHeroTab();
  }
  function removeHero(id) {
    heroAction('Hero removed in a new draft. The published website has not changed.', changeSlots(content => { content.heroVariants = content.heroVariants.filter(hero => hero.id !== id); }), { textIncluded: true });
  }
  function chooseHero(entry) {
    const mode = state.pickerMode; if (!mode) return;
    if (mode.kind === 'copy') startNewHero('copy', entry);
    else if (mode.kind === 'add') heroAction('Hero added in a new draft. The published website has not changed.', base => pagePost('heroes', { baseRevisionId: base, heroId: entry.id, heroRevisionId: entry.revisionId }));
    else heroAction('Hero changed in a new draft. The published website has not changed.', base => pagePost('hero-assignments', { baseRevisionId: base, slotId: mode.slotId, heroId: entry.id, heroRevisionId: entry.revisionId, active: slotOf(mode.slotId).active }));
  }
  byId('page-picker').addEventListener('change', event => {
    if (!mayDiscard()) { event.target.value = state.detail ? entityKey(state.detail.entity) : ''; return; }
    const entity = state.entities.find(item => entityKey(item) === event.target.value);
    if (!entity) return;
    task(async () => { await loadPage(entity); state.pending = null; message('Saved version loaded. Changes remain private until publication.'); });
  });
  byId('load-website-copy').addEventListener('click', () => {
    if (!state.detail?.hasContentImport || !mayDiscard()) return;
    const entity = state.detail.entity; const baseRevisionId = state.detail.latest.revisionId;
    task(async () => {
      const result = await request(`/entities/page/${encodeURIComponent(entity.id)}/content-imports`, { method: 'POST', body: JSON.stringify({ baseRevisionId }) });
      state.dirty = false; state.pending = null;
      await loadEntities(entityKey(entity), result.revisionId);
      message('Reviewed website copy loaded into a new saved draft. Hero selections and the published website are unchanged.');
    });
  });
  function openPublishReview() {
    if (!state.selected || !state.publication) return;
    // Preserve this request after ambiguous failures, so a retry can reconcile.
    if (!state.pending) state.pending = { requestId: `publish-${crypto.randomUUID()}`, basePublicationId: state.publication.publicationId, selections: [{ kind: state.detail.entity.kind, id: state.detail.entity.id, revisionId: state.selected.revisionId, action: 'replace' }] };
    renderRevision(byId('confirmation-summary'), state.selected); updateControls(); dialog.showModal();
  }
  byId('review-publish').addEventListener('click', () => {
    if (state.busy) return;
    // Unsaved text is saved first as the newest draft, then the confirmation shows that draft.
    if (state.dirty && !state.recovering) {
      if (!validateForm()) return;
      task(async () => { const revisionId = await saveDraft(); await loadEntities(entityKey(state.detail.entity), revisionId); openPublishReview(); });
      return;
    }
    openPublishReview();
  });
  byId('cancel-publish').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });
  byId('confirm-publish').addEventListener('click', () => {
    if (!state.pending) return;
    const pending = clone(state.pending);
    task(async () => {
      let result;
      try { result = await request('/publications', { method: 'POST', body: JSON.stringify(pending) }); }
      catch (error) {
        // A definite conflict needs a newly reviewed base after refresh. Only
        // ambiguous transport/server outcomes reuse the original request ID.
        if ([400, 403, 404, 409, 422].includes(error.status)) { state.pending = null; state.recovering = false; }
        else state.recovering = true;
        dialog.close();
        throw error;
      }
      state.pending = null; state.recovering = false; dialog.close();
      state.publication = result;
      message(`Published ${result.publicationId}. The website picks it up on its next check, usually within a minute. Other saved drafts stay private.`);
      // Refresh the saved revisions without replacing unsaved edits.
      const detail = await request(`/entities/${state.detail.entity.kind}/${encodeURIComponent(state.detail.entity.id)}`);
      const oldLatest = state.detail.latest;
      state.detail = { ...detail, latest: oldLatest };
      renderRevisions(pending.selections[0].revisionId);
      await refreshEntitySummaries();
      await loadHistory();
    });
  });
  try {
    const configuredUrl = window.WEBSITE_CMS_PREVIEW_URL || websiteOrigin()?.href;
    if (!configuredUrl) throw new Error('No published homepage URL configured');
    const destination = new URL(configuredUrl);
    if (['http:', 'https:'].includes(destination.protocol)) { byId('open-homepage').href = destination.href; byId('open-homepage').hidden = false; }
  } catch { /* Keep the link hidden until an explicit destination is configured. */ }
  const libraryForm = byId('library-form');
  function markLibraryDirty() {
    state.libraryDirty = true;
    for (const key of ['primary', 'secondary']) byId(`library-${key}-label`)?.setCustomValidity('');
    if (state.libraryNew) { byId('library-status').textContent = 'Not created yet. The hero joins the library when you choose Create hero.'; showCreateNote(); }
    else byId('library-status').textContent = 'Unsaved library changes. Save a library revision before assigning these edits to a page.';
    updateControls();
  }
  libraryForm.addEventListener('input', markLibraryDirty);
  libraryForm.addEventListener('change', markLibraryDirty);
  libraryForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!libraryShown() || state.busy || state.recovering) return;
    for (const key of ['primary', 'secondary']) {
      const label = byId(`library-${key}-label`);
      label.setCustomValidity(byId(`library-${key}-href`).value && !label.value.trim() ? 'Enter a label for this button, or choose Use page default.' : '');
      label.addEventListener('input', () => label.setCustomValidity(''), { once: true });
    }
    if (state.libraryNew) {
      if (showCreateNote()) return;
      if (!libraryForm.reportValidity()) return;
      const content = readLibraryEditor();
      task(async () => {
        const result = await request('/hero-library', { method: 'POST', body: JSON.stringify(window.WebsiteLibraryScreen.body(content)) });
        state.libraryDirty = false;
        await loadLibrary(result.id);
        byId('library-status').textContent = `Hero “${content.name.trim()}” created. Pages can choose it now.`;
        message('Hero created in the library. Choose it on a page to use it.');
      });
      return;
    }
    if (!libraryForm.reportValidity()) return;
    const id = state.libraryDetail.id; const baseRevisionId = state.libraryDetail.latest.revisionId;
    const content = readLibraryEditor();
    task(async () => {
      const result = await request(`/hero-library/${encodeURIComponent(id)}/revisions`, { method: 'POST', body: JSON.stringify({ baseRevisionId, content }) });
      state.libraryDirty = false;
      await loadLibrary();
      byId('library-status').textContent = `Library revision ${result.revisionId} saved on the server. Existing page assignments and the published website are unchanged.`;
      message('Shared hero saved. Assign its saved revision to a page separately.');
    });
  });
  byId('new-library-hero').addEventListener('click', () => {
    if (state.busy || state.recovering || !mayDiscardLibrary()) return;
    startNewHero('blank');
  });
  byId('cancel-new-hero').addEventListener('click', () => {
    if (!state.libraryNew || !mayDiscardLibrary()) return;
    if (state.libraryDetail) task(() => loadLibraryHero(state.libraryDetail.id));
  });
  byId('preview-new-hero').addEventListener('click', () => {
    if (state.libraryNew) openVisualPreview(byId('library-name').value.trim() || 'New hero', 'not created yet', [readLibraryEditor().hero], null, 'Preview of the new hero as it is in the form. Nothing is saved.');
  });
  byId('reload-library-hero').addEventListener('click', () => {
    if (!state.libraryDetail || !mayDiscardLibrary()) return;
    task(() => loadLibraryHero(state.libraryDetail.id));
  });
  byId('library-search').addEventListener('input', renderLibraryCards);
  byId('library-category').addEventListener('change', renderLibraryCards);
  byId('library-revision-picker').addEventListener('change', event => {
    state.libraryRevision = libraryRevisions(state.libraryDetail).find(revision => revision.revisionId === event.target.value);
  });
  byId('preview-library-hero').addEventListener('click', () => {
    const revision = state.libraryRevision;
    if (revision) openVisualPreview(revision.content.name, revision.revisionId, [revision.content.hero]);
  });
  byId('preview-page-revision').addEventListener('click', () => {
    if (!state.selected) return;
    const kind = state.detail.entity.kind;
    if (kind === 'page' && state.selected.content.heroVariants.length) {
      openVisualPreview(state.selected.content.title, state.selected.revisionId, state.selected.content.heroVariants, pageDefaultButtons(state.selected.content, state.detail.previewDefaults));
      window.WebsiteContentFields.preview(byId('hero-preview-sections'), kind, state.selected.content);
    } else {
      byId('content-preview-title').textContent = contentTitle(state.selected.content, kind);
      byId('content-preview-note').textContent = `Exact saved revision: ${state.selected.revisionId}. Unsaved changes are not included.`;
      byId('content-preview-body').replaceChildren();
      window.WebsiteContentFields.preview(byId('content-preview-body'), kind, state.selected.content);
      byId('content-visual-preview').showModal();
    }
  });
  byId('hero-preview-slot').addEventListener('change', renderVisualHero);
  byId('hero-visual-preview').addEventListener('close', () => { stopVisualPreview(); byId('hero-preview-stage').replaceChildren(); state.previewHeroes = []; state.previewDefaults = null; });
  window.addEventListener('beforeunload', event => { if (state.dirty || state.libraryDirty) { event.preventDefault(); event.returnValue = ''; } });
  byId('cancel-rollback').addEventListener('click', () => byId('rollback-confirmation').close());
  byId('rollback-confirmation').addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });
  byId('confirm-rollback').addEventListener('click', () => {
    if (!state.pendingRollback) return;
    const pending = clone(state.pendingRollback);
    task(async () => {
      let result;
      try { result = await request(`/publications/${encodeURIComponent(pending.publicationId)}/rollback`, { method: 'POST', body: JSON.stringify({ requestId: pending.requestId, expectedGeneration: pending.expectedGeneration }) }); }
      catch (error) {
        // A definite refusal needs a fresh look at the history. Only an ambiguous outcome keeps the request id.
        if ([400, 403, 404, 409, 422].includes(error.status)) state.pendingRollback = null;
        byId('rollback-confirmation').close();
        throw error;
      }
      state.pendingRollback = null; byId('rollback-confirmation').close();
      state.publication = result;
      message(`The website was rolled back to publication ${result.publicationId}. It picks that up on its next check, usually within a minute. Nothing was deleted and your drafts did not change.`);
      await loadHistory();
      if (state.dirty) await refreshEntitySummaries(); else await loadEntities(state.detail ? entityKey(state.detail.entity) : undefined);
    });
  });
  // Screens: the first screen lists the pages; each part below opens from it and has a way back.
  function renderHome() {
    window.WebsiteHomeScreen.render(byId('home-content'), state.entities, { openPage: page => openPart('page', page), openPart, openHistory: () => openPart('history') });
  }
  function showView(name) {
    state.view = name;
    byId('home-screen').hidden = name !== 'home';
    byId('part-nav').hidden = name === 'home';
    for (const part of document.querySelectorAll('[data-part]')) part.hidden = part.dataset.part !== name;
  }
  function openPart(part, page) {
    if (state.busy || state.recovering) return;
    if (part === 'library') { showView('library'); return; }
    if (part === 'history') { showView('history'); task(loadHistory); return; }
    const kind = part === 'page' ? 'page' : part === 'officers' ? 'officer' : 'site';
    const entity = page || state.entities.find(item => item.kind === kind);
    if (!entity) { message(kind === 'officer' ? 'No loan officer profiles are available yet.' : 'This part is not available.'); return; }
    const previous = state.scope; state.scope = kind; renderEntityPicker(entityKey(entity));
    state.tab = null;
    task(async () => {
      try { await loadPage(entity); }
      catch (error) { state.scope = previous; renderEntityPicker(state.detail ? entityKey(state.detail.entity) : undefined); throw error; }
      state.pending = null; showView('editor'); message('Saved version loaded. Changes remain private until publication.');
    });
  }
  byId('back-home').addEventListener('click', () => {
    if (state.busy || state.recovering) return;
    if ((state.dirty || state.libraryDirty) && !window.confirm('Go back to the page list and discard the unsaved changes?')) return;
    if (state.dirty) { state.dirty = false; renderEditor(); renderPagePreview(); }
    const wasNew = !!state.libraryNew; state.libraryNew = null;
    if ((state.libraryDirty || wasNew) && state.libraryDetail) renderLibraryEditor();
    state.libraryDirty = false;
    showView('home'); updateControls();
  });
  (function renderEnvironment() {
    const origin = websiteOrigin();
    byId('environment-banner').textContent = origin
      ? `Publishing from this page updates ${origin.host}. The website picks up a new publication within about a minute.`
      : 'Publishing from this page updates the website connected to this dashboard. The website picks up a new publication within about a minute.';
  })();
  task(async () => { await loadEntities(); showView(state.recovering ? 'editor' : 'home'); await loadLibrary(); await loadHistory(); message('Ready to edit. Saved drafts stay private until you publish.'); });
})();
