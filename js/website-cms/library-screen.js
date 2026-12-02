/* Hero library, "New hero" part of the website editor: the starting content, the checks and the source row.
 * Pure logic and drawing with injected data and handlers. It saves nothing; editor.js does that.
 * The server checks everything again (POST /hero-library). */
(function () {
  'use strict';
  const MAX_NAME = 80;
  function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
  }
  const clone = value => JSON.parse(JSON.stringify(value));
  const trimmed = value => typeof value === 'string' ? value.trim() : '';

  // The themes a new hero may use: the ones library heroes have now. The server accepts no other.
  const themes = heroes => [...new Set(heroes.map(entry => entry.content.category))].sort();

  // A blank hero: plain text, the first library background. `media` is the library's background list.
  function blankContent(media, theme) {
    if (!media.length) return null;
    return { name: '', category: theme || '', hero: { id: 'new-hero', active: false, headline: '', description: '', desktopAlign: 'left', mobileAlign: 'center', overlayOpacity: 0.4, media: clone(media[0]) } };
  }
  // A copy of a library hero. The name gets " copy" (kept inside the name limit); the server makes the id.
  function copyContent(entry) {
    const content = clone(entry.content);
    content.name = `${content.name} copy`.slice(0, MAX_NAME).trim();
    content.hero.active = false;
    return content;
  }
  // The first thing that stops "Create hero", as a sentence for the screen; '' when nothing does.
  function problem(content, heroes) {
    const name = trimmed(content.name);
    if (!name) return 'Enter a name for the new hero.';
    if (name.length > MAX_NAME) return `The name can have at most ${MAX_NAME} characters.`;
    if (heroes.some(entry => trimmed(entry.content.name).toLowerCase() === name.toLowerCase())) return 'A hero with this name exists. Choose another name.';
    if (!themes(heroes).includes(content.category)) return 'Choose a theme.';
    if (!trimmed(content.hero.headline)) return 'Enter a headline.';
    if (!trimmed(content.hero.description)) return 'Enter a description.';
    return '';
  }
  // The exact request body of POST /hero-library.
  const body = content => ({ name: trimmed(content.name), category: content.category, hero: clone(content.hero) });

  // source: { kind: 'blank' | 'copy', name }. handlers: { chooseExisting, chooseBlank }. canBlank false: no background to start with.
  function renderSource(container, source, handlers, canBlank = true) {
    container.replaceChildren();
    container.append(node('span', 'Start from', 'library-source-label'));
    const existing = node('button', 'An existing hero…', 'button secondary'); existing.type = 'button'; existing.dataset.source = 'copy';
    existing.setAttribute('aria-pressed', String(source.kind === 'copy'));
    existing.addEventListener('click', () => handlers.chooseExisting());
    const blank = node('button', 'Blank', 'button secondary'); blank.type = 'button'; blank.dataset.source = 'blank';
    blank.setAttribute('aria-pressed', String(source.kind === 'blank')); blank.disabled = !canBlank;
    blank.addEventListener('click', () => handlers.chooseBlank());
    container.append(existing, blank);
    const note = source.kind === 'copy' ? `Copy of ${source.name}.` : !canBlank ? 'The library has no backgrounds, so Blank is off.' : 'Blank design.';
    container.append(node('span', note, 'library-source-note'));
  }

  window.WebsiteLibraryScreen = { themes, blankContent, copyContent, problem, body, renderSource, MAX_NAME };
})();
