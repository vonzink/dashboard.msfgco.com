// WEBSITE_TEST_DEPENDENCIES=/absolute/website/workspace node tests/frontend/websiteCmsContent.browser.cjs
// Uses the website's existing Playwright. All responses intercepted; no server or live publication.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
if (!process.env.WEBSITE_TEST_DEPENDENCIES) throw Error('Set WEBSITE_TEST_DEPENDENCIES');
const { chromium, expect } = createRequire(resolve(process.env.WEBSITE_TEST_DEPENDENCIES, 'package.json'))('@playwright/test');
const root = resolve(__dirname, '../../..');
const fixture = JSON.parse(readFileSync(resolve(root, 'backend/contracts/website/v1/fixtures/published.json')));
const clone = value => JSON.parse(JSON.stringify(value));
(async () => {
 const browser = await chromium.launch({ headless:true });
 try {
  const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const home=clone(fixture.pages.find(p=>p.path==='/'));home.id='shared-id';home.heroVariants=home.heroVariants.slice(0,2);
  const libraryHero=(id,headline)=>({id,active:false,headline,description:`${headline} text`,desktopAlign:'left',mobileAlign:'center',overlayOpacity:0.4,media:{kind:'image',desktopAsset:'/media/synthetic/image.jpg',mobileAsset:'/media/synthetic/image.jpg'}});
  const library=['a','b','c'].map(n=>({id:`lib-${n}`,revisionId:`lib-${n}-r1`,content:{name:`Library ${n.toUpperCase()}`,category:n==='c'?'Seasonal':'Everyday',hero:libraryHero(`lib-${n}`,`Headline ${n.toUpperCase()}`)}}));
  const calls=[];const heroCreates=[];
  home.sections.push({type:'intro',id:'rich',heading:'Rich content',body:[{type:'paragraph',content:[{type:'text',text:'Plain '},{type:'strong',text:'Bold'},{type:'emphasis',text:'Emphasis'},{type:'link',text:'Link',href:'/contact'}]},{type:'list',ordered:true,items:[[{type:'text',text:'First item'}]]}]});
  const officer={...clone(fixture.officers[0]),id:'shared-id',name:'Review Officer'};
  const make=(kind,id,content,published=true)=>({entity:{kind,id},latest:{revisionId:`${kind}-original`,content:clone(content)},published:published?{revisionId:`${kind}-original`,content:clone(content)}:null,revisions:[{revisionId:`${kind}-original`,content:clone(content)}]});
  const entries={page:make('page',home.id,home),officer:make('officer',officer.id,officer,false),site:make('site','company-settings',fixture.site)};
  let version=0;let failHero=false;let publication={publicationId:'pub-original',generation:1};let failSave=false;let lastPublish;let lastRollback;const history=[{publicationId:'pub-current',kind:'publish',actorId:'1',actorName:'Admin One',at:'2026-11-30T12:00:00.000Z',isCurrent:true},{publicationId:'pub-original',kind:'initial',actorId:'system-bootstrap',actorName:'Initial release',at:'2026-11-29T12:00:00.000Z',isCurrent:false}];
  await page.route('http://127.0.0.1:3499/**',async route=>{
   const request=route.request(),url=new URL(request.url()),json=data=>route.fulfill({json:data});
   if(url.pathname==='/website-cms.html')return route.fulfill({contentType:'text/html',body:readFileSync(resolve(root,'website-cms.html'),'utf8').replace(/<script data-dashboard-auth\b[^>]*><\/script>/g,'').replace('name="website-cms-csrf" content=""','name="website-cms-csrf" content="synthetic"')});
   if(url.pathname.startsWith('/js/')||url.pathname.startsWith('/css/'))return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'application/javascript',body:readFileSync(resolve(root,`.${url.pathname}`),'utf8')});
   if(url.pathname==='/api/website-cms/hero-library'&&request.method()==='POST'){const body=request.postDataJSON();heroCreates.push(body);assert.deepEqual(Object.keys(body),['name','category','hero']);const id=`custom-${heroCreates.length}`;library.push({id,revisionId:`${id}-r1`,content:{name:body.name,category:body.category,hero:{...clone(body.hero),id,active:false}}});return json({id,revisionId:`${id}-r1`});}
   if(url.pathname==='/api/website-cms/hero-library')return json({heroes:clone(library),media:[libraryHero('x','x').media,{kind:'video',name:'synthetic-v1'}],artwork:[]});
   const libOne=/^\/api\/website-cms\/hero-library\/([^/]+)$/.exec(url.pathname);
   if(libOne){const d=library.find(h=>h.id===libOne[1]);return json({id:d.id,latest:{revisionId:d.revisionId,content:clone(d.content)},revisions:[{revisionId:d.revisionId,content:clone(d.content)}]});}
   const heroOp=/^\/api\/website-cms\/entities\/page\/([^/]+)\/(hero-assignments|heroes)$/.exec(url.pathname);
   if(heroOp&&request.method()==='POST'){if(failHero){failHero=false;return route.fulfill({status:409,json:{error:'conflict'}});}const e=entries.page,body=request.postDataJSON();calls.push({op:heroOp[2],body});assert.equal(body.baseRevisionId,e.latest.revisionId);const d=library.find(h=>h.id===body.heroId&&h.revisionId===body.heroRevisionId);assert(d);const c=clone(e.latest.content);
    if(heroOp[2]==='heroes'){const n=Math.max(-1,...c.heroVariants.map(h=>Number(h.id.slice(5))))+1;c.heroVariants.push({...clone(d.content.hero),id:`hero-${n}`,active:true});}
    else{const i=c.heroVariants.findIndex(h=>h.id===body.slotId);assert(i>=0);c.heroVariants[i]={...clone(d.content.hero),id:body.slotId,active:body.active};}
    e.latest={revisionId:`draft-${++version}`,content:c};e.revisions.push(clone(e.latest));return json({revisionId:e.latest.revisionId});}
   if(url.pathname==='/api/website-cms/entities')return json({entities:Object.values(entries).map(e=>({kind:e.entity.kind,id:e.entity.id,path:e.latest.content.path,title:e.latest.content.title||e.latest.content.name||'Company contact',publishedRevisionId:e.published?.revisionId,hasUnpublishedChanges:e.published?.revisionId!==e.latest.revisionId,...(e.entity.kind==='page'?{template:'home',group:'Main pages'}:{})})),publication});
   const match=/^\/api\/website-cms\/entities\/(page|officer|site)\/([^/]+)(\/revisions)?$/.exec(url.pathname);
   if(match){const e=entries[match[1]];assert.equal(decodeURIComponent(match[2]),e.entity.id);
    if(request.method()==='GET')return json({...clone(e),publication,photoAssets:[officer.photoAsset]});
    if(failSave){failSave=false;return route.fulfill({status:409,json:{error:'conflict'}});}
    const body=request.postDataJSON();calls.push({op:'revisions',body});assert.equal(body.baseRevisionId,e.latest.revisionId);e.latest={revisionId:`draft-${++version}`,content:body.content};e.revisions.push(clone(e.latest));return json({revisionId:e.latest.revisionId});
   }
   if(url.pathname==='/api/website-cms/publications'&&request.method()==='GET')return json({current:publication,publications:history});
   const rollback=/^\/api\/website-cms\/publications\/([^/]+)\/rollback$/.exec(url.pathname);
   if(rollback&&request.method()==='POST'){lastRollback={publicationId:decodeURIComponent(rollback[1]),...request.postDataJSON()};publication={publicationId:lastRollback.publicationId,generation:publication.generation+1,status:'active'};return json(publication);}
   if(url.pathname==='/api/website-cms/publications'){lastPublish=request.postDataJSON();const selection=lastPublish.selections[0],e=entries[selection.kind];e.published=clone(e.revisions.find(r=>r.revisionId===selection.revisionId));publication={publicationId:`pub-${version}`,generation:publication.generation+1};return json(publication);}
   return route.fulfill({status:404,body:''});
  });
  await page.goto('http://127.0.0.1:3499/website-cms.html');await expect(page.locator('#status')).toContainText('Ready to edit');
  // First screen: the page list shows; no editor part is visible until a row or tile is opened.
  const toHome=async()=>{const accept=d=>d.accept();page.on('dialog',accept);await page.locator('#back-home').click();page.off('dialog',accept);await expect(page.locator('#home-screen')).toBeVisible();};
  const openTile=async part=>{await page.locator(`.home-tile[data-tile="${part}"]`).click();};
  await expect(page.locator('#home-screen h3')).toHaveText(['Main pages']);
  await expect(page.locator('.page-row')).toHaveCount(1);await expect(page.locator('.page-row')).toContainText('Homepage');await expect(page.locator('.page-row')).toContainText('Published');
  await expect(page.locator('.home-tile')).toHaveCount(3);await expect(page.locator('#editor')).toBeHidden();await expect(page.locator('#hero-library')).toBeHidden();await expect(page.locator('#back-home')).toBeHidden();
  await page.locator('.page-row').click();await expect(page.locator('#editor')).toBeVisible();await expect(page.locator('#home-screen')).toBeHidden();
  // Page screen: header, tabs and the old parts are gone.
  await expect(page.locator('#editor-title')).toHaveText('Homepage');await expect(page.locator('#editor-address')).toHaveText('/');await expect(page.locator('#draft-state')).toHaveText('Published');
  await expect(page.locator('#page-tabs .tab')).toHaveText(['Heroes','Page text','Sections','FAQs']);
  await expect(page.locator('#page-picker-wrap')).toBeHidden();for(const gone of ['#refresh','#revision-picker','#publication-id','.hero-assignment','#hero-fields'])await expect(page.locator(gone)).toHaveCount(0);
  await expect(page.locator('#tab-heroes .hero-card')).toHaveCount(2);await expect(page.locator('#tab-heroes input[type=text],#tab-heroes textarea')).toHaveCount(0);await expect(page.locator('#page-preview .panel-hero')).toContainText(home.heroVariants[0].headline);
  const openSection=async(tab,i)=>{await page.locator(`[data-tab="${tab}"]`).click();const d=page.locator('#section-fields details').nth(i);if(!(await d.evaluate(x=>x.open)))await d.locator('summary').click();};
  const i=home.sections.length-1,q=home.sections.findIndex(s=>s.type==='faq');
  await openSection('sections',i);await page.locator(`#section-${i}-body-0-1-text`).fill('Edited bold');await page.locator(`#section-${i}-body-0-3-href`).fill('/loan-officers');await openSection('faqs',q);await page.locator(`#section-${q}-faq-0-question`).fill('Revised question?');
  await expect(page.locator('#draft-state')).toHaveText('Unsaved changes');await expect(page.locator('#preview-note')).toBeVisible();await expect(page.locator('#page-preview')).toContainText('Revised question?');
  await page.locator('#save-draft').click();await expect(page.locator('#status')).toContainText('Draft saved');
  assert.equal(entries.page.latest.content.sections[i].body[0].content[1].type,'strong');assert.equal(entries.page.latest.content.sections[i].body[0].content[1].text,'Edited bold');assert.equal(entries.page.latest.content.sections[i].body[0].content[3].href,'/loan-officers');assert.equal(entries.page.latest.content.sections[i].body[1].ordered,true);
  assert.equal(entries.page.published.content.sections[q].items[0].question,home.sections[q].items[0].question);await expect(page.locator('#page-preview')).toContainText('Revised question?');await expect(page.locator('#draft-state')).toHaveText('Draft not published');
  // Publish with unsaved text: the text is saved first as the newest draft, then the confirmation shows, then that draft is published.
  const saved=entries.page.latest.revisionId;await openSection('faqs',q);await page.locator(`#section-${q}-faq-0-question`).fill('Unsaved question');await expect(page.locator('#page-preview')).toContainText('Unsaved question');await expect(page.locator('#publish-note')).toContainText('saves your text changes first');
  await page.locator('#review-publish').click();await expect(page.locator('#publish-confirmation')).toBeVisible();assert.notEqual(entries.page.latest.revisionId,saved);assert.equal(entries.page.latest.content.sections[q].items[0].question,'Unsaved question');
  await page.locator('#confirm-publish').click();await expect(page.locator('#status')).toContainText('Published');assert.equal(lastPublish.selections[0].revisionId,entries.page.latest.revisionId);assert.equal(entries.page.published.content.sections[q].items[0].question,'Unsaved question');await expect(page.locator('#review-publish')).toBeDisabled();await expect(page.locator('#publish-note')).toContainText('already live');
  // Heroes are selected, never edited: change, add, switch, remove. Each saves a new draft by itself.
  const card=id=>page.locator(`.hero-card[data-hero-id="${id}"]`),act=(a,id)=>page.locator(`[data-hero-action="${a}"][data-hero-id="${id}"]`),pick=async name=>{await expect(page.locator('#hero-picker')).toBeVisible();await page.locator('#hero-picker-cards .library-card',{hasText:name}).click();await expect(page.locator('#hero-picker')).toBeHidden();};
  await page.locator('[data-tab="heroes"]').click();
  await act('change','hero-0').click();await expect(page.locator('#picker-search')).toBeFocused();await page.locator('#picker-category').selectOption('Seasonal');await expect(page.locator('#hero-picker-cards .library-card')).toHaveCount(1);await page.locator('#picker-category').selectOption('');
  // Type to filter (name, theme, headline); Enter chooses the first result; Escape closes.
  await page.locator('#picker-search').fill('everyday');await expect(page.locator('#hero-picker-cards .library-card')).toHaveCount(2);await page.locator('#picker-search').fill('headline c');await expect(page.locator('#hero-picker-cards .library-card')).toHaveCount(1);await expect(page.locator('#hero-picker-cards .library-card')).toContainText('Library C');await page.keyboard.press('Escape');await expect(page.locator('#hero-picker')).toBeHidden();
  await act('change','hero-0').click();await expect(page.locator('#picker-search')).toBeFocused();await expect(page.locator('#picker-search')).toHaveValue('');await page.keyboard.type('library b');await expect(page.locator('#hero-picker-cards .library-card')).toHaveCount(1);await page.keyboard.press('Enter');await expect(page.locator('#hero-picker')).toBeHidden();
  await expect(page.locator('#status')).toContainText('Hero changed');assert.deepEqual(calls.at(-1),{op:'hero-assignments',body:{baseRevisionId:calls.at(-1).body.baseRevisionId,slotId:'hero-0',heroId:'lib-b',heroRevisionId:'lib-b-r1',active:true}});await expect(card('hero-0')).toContainText('Library B');await expect(page.locator('#page-preview .panel-hero')).toContainText('Headline B');
  await page.locator('[data-hero-action="add"]').click();await pick('Library C');await expect(page.locator('#status')).toContainText('Hero added');assert.equal(calls.at(-1).op,'heroes');assert.deepEqual(Object.keys(calls.at(-1).body).sort(),['baseRevisionId','heroId','heroRevisionId']);assert.equal(calls.at(-1).body.heroId,'lib-c');await expect(page.locator('.hero-card')).toHaveCount(3);
  await act('active','hero-1').uncheck();await expect(page.locator('#status')).toContainText('switched off');assert.equal(calls.at(-1).op,'revisions');assert.equal(entries.page.latest.content.heroVariants[1].active,false);await expect(act('active','hero-1')).not.toBeChecked();
  await act('remove','hero-2').click();await expect(page.locator('.hero-card')).toHaveCount(2);assert.deepEqual(entries.page.latest.content.heroVariants.map(h=>h.id),['hero-0','hero-1']);
  await act('remove','hero-1').click();await expect(page.locator('.hero-card')).toHaveCount(1);await expect(act('remove','hero-0')).toBeDisabled();await expect(page.locator('.hero-notes')).toContainText('needs at least 1 hero, so Remove is off');
  // Unsaved text is saved first, never lost, never refused.
  await page.locator('[data-tab="text"]').click();await page.locator('#page-title').fill('Title kept');await expect(page.locator('#page-preview')).toContainText('Title kept');await expect(page.locator('#preview-note')).toBeVisible();await page.locator('[data-tab="heroes"]').click();const before=calls.length;
  await act('change','hero-0').click();await expect(page.locator('.picker-tile.is-current')).toHaveCount(1);await expect(page.locator('.picker-tile.is-current')).toContainText('Library B');await expect(page.locator('.picker-tile.is-current')).toContainText('In this slot now');await expect(page.locator('.picker-tile').first().locator('.picker-headline')).toHaveText('Headline A');await pick('Library C');await expect(page.locator('#status')).toContainText('Hero changed');assert.deepEqual(calls.slice(before).map(c=>c.op),['revisions','hero-assignments']);assert.equal(entries.page.latest.content.title,'Title kept');assert.equal(entries.page.latest.content.heroVariants[0].headline,'Headline C');
  await page.locator('[data-tab="text"]').click();await expect(page.locator('#page-title')).toHaveValue('Title kept');
  // Home keeps one active hero: the only active hero cannot be switched off, with the reason on screen. A second hero lifts that.
  await page.locator('[data-tab="heroes"]').click();await expect(act('active','hero-0')).toBeDisabled();await expect(page.locator('.hero-notes')).toContainText('The homepage needs one active hero.');await page.locator('[data-hero-action="add"]').click();await pick('Library A');await expect(page.locator('.hero-card')).toHaveCount(2);await expect(act('active','hero-0')).toBeEnabled();
  await page.locator('[data-tab="text"]').click();await page.locator('#page-title').fill('Title two');await page.locator('[data-tab="heroes"]').click();const before2=calls.length;
  await act('active','hero-0').uncheck();await expect(page.locator('#status')).toContainText('switched off');assert.deepEqual(calls.slice(before2).map(c=>c.op),['revisions']);assert.equal(entries.page.latest.content.title,'Title two');assert.equal(entries.page.latest.content.heroVariants[0].active,false);
  // A conflict shows the existing message and reloads the saved page.
  failHero=true;await act('change','hero-0').click();await pick('Library A');await expect(page.locator('#error')).toContainText('Another revision');await expect(page.locator('#draft-state')).toHaveText('Draft not published');
  // Text typed but not saved stays after a refused hero action.
  await page.locator('[data-tab="text"]').click();await page.locator('#page-title').fill('Typed and kept');failHero=true;await page.locator('[data-tab="heroes"]').click();await act('change','hero-0').click();await pick('Library A');await expect(page.locator('#error')).toContainText('Another revision');await page.locator('[data-tab="text"]').click();await expect(page.locator('#page-title')).toHaveValue('Typed and kept');
  // Publish saves the typed text first, then publishes the newest saved draft.
  await page.locator('#review-publish').click();await page.locator('#confirm-publish').click();await expect(page.locator('#status')).toContainText('Published');assert.equal(lastPublish.selections[0].revisionId,entries.page.latest.revisionId);assert.equal(entries.page.published.content.title,'Typed and kept');
  await toHome();await expect(page.locator('.page-row')).toHaveText('Homepage/Published');await openTile('officers');await expect(page.locator('#officer-name')).toHaveValue('Review Officer');await expect(page.locator('#page-only-fields')).toBeHidden();await page.locator('#officer-biography').fill('Updated profile biography.');await page.locator('#save-draft').click();await expect(page.locator('#status')).toContainText('Draft saved');assert.equal(entries.officer.latest.content.biography,'Updated profile biography.');assert.equal(entries.officer.latest.content.slug,officer.slug);
  await page.locator('#preview-page-revision').click();await expect(page.locator('#content-preview-body')).toContainText('Updated profile biography.');await page.getByRole('button',{name:'Close content preview',exact:true}).click();await page.locator('#officer-biography').fill('Unsaved officer changes');await page.locator('#review-publish').click();await page.locator('#confirm-publish').click();await expect(page.locator('#status')).toContainText('Published');assert.equal(lastPublish.selections[0].kind,'officer');
  await expect(page.locator('#page-picker option:checked')).not.toContainText('Not published');
  await expect(page.locator('#page-picker')).toHaveValue(JSON.stringify(['officer','shared-id']));
  await expect(page.locator('#officer-biography')).toHaveValue('Unsaved officer changes');
  await toHome();await page.locator('.page-row').click();
  await openSection('sections',home.sections.findIndex(x=>x.type==='officer-introduction'));
  await expect(page.getByRole('checkbox',{name:'Review Officer',exact:true})).toBeVisible();
  await toHome();await openTile('site');await expect(page.locator('#site-email')).toBeVisible();await page.locator('#site-email').fill('review@example.invalid');failSave=true;await page.locator('#save-draft').click();await expect(page.locator('#error')).toContainText('Another revision');await expect(page.locator('#site-email')).toHaveValue('review@example.invalid');await page.locator('#save-draft').click();await expect(page.locator('#status')).toContainText('Draft saved');assert.equal(entries.site.latest.content.contact.email,'review@example.invalid');assert.deepEqual(entries.site.latest.content.navigation,fixture.site.navigation);assert.deepEqual(entries.site.latest.content.company,fixture.site.company);
  await page.locator('#review-publish').click();await page.locator('#confirm-publish').click();await expect(page.locator('#status')).toContainText('Published');assert.equal(lastPublish.selections[0].kind,'site');await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
  // Application provider (site), Blink address and read-only slug (officer), wording, history and rollback.
  await expect(page.locator('#environment-banner')).toContainText('Publishing from this page updates');
  await expect(page.locator('#site-application-provider')).toHaveValue('own');
  await page.locator('#site-application-provider').selectOption('blink');
  await page.locator('#save-draft').click();await expect(page.locator('#status')).toContainText('Draft saved');
  assert.equal(entries.site.latest.content.applicationProvider,'blink');
  await toHome();await openTile('officers');
  await expect(page.locator('#officer-slug')).toHaveValue(officer.slug);
  await expect(page.locator('#officer-slug')).toHaveAttribute('readonly','');
  await page.locator('#officer-blink').fill('https://blink.example.test/review-officer');
  await page.locator('#save-draft').click();await expect(page.locator('#status')).toContainText('Draft saved');
  assert.equal(entries.officer.latest.content.blinkUrl,'https://blink.example.test/review-officer');
  await page.locator('#officer-blink').fill('http://blink.example.test/not-https');
  assert.equal(await page.locator('#officer-blink').evaluate(input=>input.checkValidity()),false);
  await page.locator('#officer-blink').fill('');
  assert.equal(await page.locator('#officer-blink').evaluate(input=>input.checkValidity()),true);
  // Hero library: compact cards, then New hero from an existing hero, then pick it on a page.
  await toHome();await openTile('library');await expect(page.locator('#hero-library')).toBeVisible();
  await expect(page.locator('#library-cards .library-card')).toHaveCount(3);
  assert((await page.locator('#library-cards .library-card').first().boundingBox()).height<150);
  await page.locator('#new-library-hero').click();
  await expect(page.locator('#library-editor-title')).toHaveText('New hero');await expect(page.locator('#save-library-hero')).toHaveText('Create hero');await expect(page.locator('#library-source')).toContainText('Blank design.');
  await page.locator('[data-source="copy"]').click();await expect(page.locator('#hero-picker-title')).toHaveText('Start from a hero');
  await pick('Library C');
  await expect(page.locator('#library-source')).toContainText('Copy of Library C.');await expect(page.locator('#library-name')).toHaveValue('Library C copy');await expect(page.locator('#library-category-name')).toHaveValue('Seasonal');await expect(page.locator('#library-headline')).toHaveValue('Headline C');
  // A name that exists is refused on screen before any request is sent.
  await page.locator('#library-name').fill('library a');await expect(page.locator('#library-create-note')).toContainText('exists');await page.locator('#save-library-hero').click();assert.equal(heroCreates.length,0);
  await page.locator('#library-name').fill('Winter made');await page.locator('#library-headline').fill('Made in the library');await expect(page.locator('#library-create-note')).toBeHidden();
  await page.locator('#preview-new-hero').click();await expect(page.locator('#hero-preview-stage h3')).toHaveText('Made in the library');await expect(page.locator('#hero-preview-note')).toContainText('Nothing is saved');await page.getByRole('button',{name:'Close hero preview',exact:true}).click();
  await page.locator('#save-library-hero').click();await expect(page.locator('#library-status')).toContainText('Hero “Winter made” created');
  assert.equal(heroCreates.length,1);assert.equal(heroCreates[0].name,'Winter made');assert.equal(heroCreates[0].category,'Seasonal');assert.equal(heroCreates[0].hero.headline,'Made in the library');
  await expect(page.locator('#library-cards .library-card')).toHaveCount(4);await expect(page.locator('#library-editor-title')).toHaveText('Winter made');await expect(page.locator('.library-card[aria-pressed="true"]')).toContainText('Winter made');await expect(page.locator('#save-library-hero')).toHaveText('Save library revision');await expect(page.locator('#library-source')).toBeHidden();
  // Cancel returns to the selected hero; Blank starts with the first library background and no text.
  await page.locator('#new-library-hero').click();await page.locator('[data-source="blank"]').click();await expect(page.locator('#library-headline')).toHaveValue('');await page.locator('#cancel-new-hero').click();await expect(page.locator('#library-editor-title')).toHaveText('Winter made');
  // The new hero is in the page picker and can be chosen for a slot.
  await toHome();await page.locator('.page-row').click();await page.locator('[data-tab="heroes"]').click();
  await act('change','hero-0').click();await expect(page.locator('#hero-picker-cards .library-card')).toHaveCount(4);await pick('Winter made');
  await expect(page.locator('#status')).toContainText('Hero changed');assert.equal(calls.at(-1).body.heroId,'custom-1');
  await toHome();await expect(page.locator('#hero-library')).toBeHidden();await page.locator('[data-action="history"]').click();
  await expect(page.locator('#history-list li')).toHaveCount(2);
  await expect(page.locator('#history-list li').first()).toContainText('Live now');
  await page.getByRole('button',{name:'Roll back to this publication'}).click();
  await expect(page.locator('#rollback-note')).toContainText('Nothing is deleted');
  const generationBefore=publication.generation;
  await page.locator('#confirm-rollback').click();
  await expect(page.locator('#status')).toContainText('rolled back');
  assert.equal(lastRollback.publicationId,'pub-original');assert.equal(lastRollback.expectedGeneration,generationBefore);assert.match(lastRollback.requestId,/^rollback-/);
  // A non-admin (server answers 403) sees no page list, no tiles and no editor part.
  const denied=await browser.newPage({viewport:{width:1440,height:1000}});
  await denied.route('http://127.0.0.1:3499/**',async route=>{const url=new URL(route.request().url());
   if(url.pathname==='/website-cms.html')return route.fulfill({contentType:'text/html',body:readFileSync(resolve(root,'website-cms.html'),'utf8').replace(/<script data-dashboard-auth\b[^>]*><\/script>/g,'').replace('name="website-cms-csrf" content=""','name="website-cms-csrf" content="synthetic"')});
   if(url.pathname.startsWith('/js/')||url.pathname.startsWith('/css/'))return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'application/javascript',body:readFileSync(resolve(root,`.${url.pathname}`),'utf8')});
   return route.fulfill({status:403,json:{error:'forbidden'}});});
  await denied.goto('http://127.0.0.1:3499/website-cms.html');await expect(denied.locator('#error')).toContainText('Only dashboard admins');
  await expect(denied.locator('#home-screen')).toBeHidden();await expect(denied.locator('.page-row')).toHaveCount(0);await expect(denied.locator('.home-tile')).toHaveCount(0);await expect(denied.locator('[data-part]:visible')).toHaveCount(0);
  console.log('PASS page screen tabs, hero change/add/switch/remove, text kept, publish saves first, structured rich text, exact saved revision, private drafts, kind/id collision, unpublished officer, contact-only edits, conflict retention, mobile width, no browser errors');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
