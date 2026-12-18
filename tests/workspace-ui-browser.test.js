'use strict';
const { openWorkspaceTools } = require('./browser-ui');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn,execFileSync}=require('node:child_process'),{chromium}=require('playwright-core');
test('workspace UI keeps keyboard focus, pending choices and long-dialog controls reliable',async t=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'dita-workspace-ui-')),repo=path.join(temp,'docs');await fs.mkdir(repo);
 const source='<topic id="a"><title>Alpha</title><prolog><metadata><data><title>Hidden metadata title</title></data></metadata></prolog><body><section><title>First section</title><p>Command<fn>通用说明。M100：ONE。M300：TWO。</fn></p></section><section><title>Second section</title><p>Tail<fn>第二条注脚。</fn></p></section></body></topic>';
 for(const[p,s]of Object.entries({'a.dita':source,'b.dita':'<topic id="b"><title>Beta</title><body><p>Second document</p></body></topic>','main.ditamap':'<map><title>Manual</title><topicref href="a.dita"/><topicref href="b.dita"/></map>','.dita-project.json':'{"schema":1,"models":["M100","M300"]}'}))await fs.writeFile(path.join(repo,p),s);
 for(const args of [['init'],['add','.'],['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture'],['branch','feature']])execFileSync('git',args,{cwd:repo,stdio:'ignore'});
 const port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
 const server=spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),env:{...process.env,DOCS_ROOT:repo,REPOSITORIES_ROOT:temp,PORT:String(port)},stdio:['ignore','pipe','pipe']});let browser;
 t.after(async()=>{await browser?.close();if(server.exitCode==null){server.kill();await new Promise(resolve=>server.once('exit',resolve));}await fs.rm(temp,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('server timeout')),10000);server.stdout.once('data',()=>{clearTimeout(timer);resolve();});server.once('error',reject);});
 browser=await chromium.launch({headless:true,...(process.env.DITA_CHROMIUM_EXECUTABLE?{executablePath:process.env.DITA_CHROMIUM_EXECUTABLE}:{})});
 const page=await browser.newPage({viewport:{width:1366,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
 await page.goto('http://127.0.0.1:'+port);await page.waitForFunction(()=>window.DitaApp?.state.root&&!window.DitaApp.workspace.busy);
 const check=(name,action)=>t.test(name,async()=>{try{await action();}catch(error){console.error(error);throw error;}});
 const open=file=>page.evaluate(file=>window.DitaApp.openFile(file),file);

 await check('menus disable unavailable actions and support arrows, focus return and panel-safe Escape',async()=>{
  assert.equal(await page.locator('#saveButton').isDisabled(),true);
  await page.locator('[data-menu=file]').focus();await page.keyboard.press('ArrowDown');assert.equal(await page.locator('[data-menu=file]').getAttribute('aria-expanded'),'true');assert.equal(await page.getByRole('menuitem',{name:'保存',exact:true}).isDisabled(),true);
  await page.keyboard.press('End');assert.equal(await page.evaluate(()=>document.activeElement.textContent),'新建文档');await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.dataset.menu),'file');
  await open('a.dita');await page.click('#footnotesButton');await page.locator('.footnote-card').first().waitFor();await page.click('[data-menu=file]');await page.keyboard.press('ArrowDown');await page.keyboard.press('Escape');
  assert.equal(await page.locator('#footnotesPanel').isVisible(),true);assert.equal(await page.locator('#menuPopup').isVisible(),false);await page.click('[data-menu=file]');await page.locator('#visualEditor [data-dita-source=p]').first().click();assert.equal(await page.locator('#menuPopup').isVisible(),false);await page.click('#inspectorCloseButton');
 });
 await check('document tabs support keyboard switching and navigation tabs use one keyboard entry',async()=>{
  await open('b.dita');await page.locator('#tabs [data-path="a.dita"]').focus();await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>document.activeElement.dataset.path==='b.dita');
  await page.keyboard.press('Home');await page.waitForFunction(()=>window.DitaApp.state.activePath==='a.dita'&&document.activeElement.dataset.path==='a.dita');
  await page.locator('.view-tab[data-view=map]').focus();await page.keyboard.press('End');assert.equal(await page.locator('.view-tab[tabindex="0"]').count(),1);assert.equal(await page.locator('#searchView').isVisible(),true);await page.keyboard.press('Home');
 });
 await check('outline matches source identities, ignores metadata titles and updates while writing',async()=>{
  await page.evaluate(() => {
    window.firstBody = document.querySelector('#visualEditor p');
    window.outlineParses = 0;
    const parse = DOMParser.prototype.parseFromString;
    DOMParser.prototype.parseFromString = function (...args) { window.outlineParses++; return parse.apply(this, args); };
    window.finishOutlineCount = () => { DOMParser.prototype.parseFromString = parse; return window.outlineParses; };
  });
  await page.click('.view-tab[data-view=outline]');assert.deepEqual(await page.locator('.outline-item').allTextContents(),['Alpha','First section','Second section']);
  await page.getByRole('button',{name:'Second section',exact:true}).click();assert.equal(await page.locator('#visualEditor .author-focus').innerText(),'Second section');
  assert.equal(await page.evaluate(() => window.finishOutlineCount()), 0);
  assert.equal(await page.evaluate(() => window.firstBody === document.querySelector('#visualEditor p')), true);
  const heading=page.locator('#visualEditor h3').last();await heading.click();await page.keyboard.press('End');await page.keyboard.insertText(' Updated');await page.waitForFunction(()=>document.getElementById('outline').textContent.includes('Updated'));await page.click('#authorUndoButton');
  assert.equal(await page.evaluate(()=>window.DitaApp.state.filesMap.get('a.dita').current),source);
 });
 await check('manual outline resolves repeated XML paths in the correct chapter without remounting', async () => {
  await open('main.ditamap');
  await page.waitForSelector('.map-topic-surface[data-map-topic-path="b.dita"]');
  await page.click('.view-tab[data-view=outline]');
  assert.deepEqual(await page.locator('.outline-item').allTextContents(), ['Alpha', 'First section', 'Second section', 'Beta']);
  await page.evaluate(() => { window.originalChapters = [...document.querySelectorAll('.map-topic-surface')]; });
  const filter = page.locator('#outlineFilter');
  await filter.fill('SECOND');
  assert.deepEqual(await page.locator('.outline-item:visible').allTextContents(), ['Alpha', 'Second section']);
  assert.equal(await page.locator('#outlineCount').textContent(), '1 / 4');
  await filter.press('Enter');
  assert.equal(await page.locator('#outline [aria-current]').textContent(), 'Second section');
  await filter.fill('未命中');
  assert.ok(await page.locator('#outlineNoMatches').isVisible());
  await filter.press('Escape');
  assert.equal(await page.locator('.outline-item:visible').count(), 4);
  await filter.fill('Beta');
  await filter.press('ArrowDown');
  assert.equal(await page.locator('.outline-item:focus').textContent(), 'Beta');
  await page.keyboard.press('Enter');
  await filter.fill('');
  assert.equal(await page.locator('.map-topic-surface[data-map-topic-path="b.dita"] h2.author-focus').innerText(), 'Beta');
  assert.ok(await page.evaluate(() => window.originalChapters.every(node => node.isConnected)));
  assert.equal(await page.evaluate(() => window.DitaApp.state.activePath), 'main.ditamap');
  await page.click('#previewButton');
  await page.waitForSelector('.map-topic-surface[data-map-topic-path="b.dita"]');
  await page.locator('#outline').getByRole('button', { name: 'First section', exact: true }).click();
  assert.equal(await page.evaluate(() => window.DitaApp.state.mode), 'preview');
  assert.equal(await page.locator('.map-topic-surface[data-map-topic-path="a.dita"] h3.author-focus').innerText(), 'First section');
  await filter.fill('Beta');
  await page.click('#visualButton'); await open('a.dita');
  assert.equal(await filter.inputValue(), '');
  await page.click('#sourceButton');
  await page.locator('#outline').getByRole('button', { name: 'Second section', exact: true }).click();
  assert.equal(await page.evaluate(() => window.DitaApp.state.mode), 'visual');
  assert.equal(await page.locator('#visualEditor h3.author-focus').innerText(), 'Second section');
 });
 await check('a pending workspace switch blocks editing and a failed switch restores the same buffer',async()=>{
  await page.click('.view-tab[data-view=map]');await page.click('#sourceButton');const before=await page.inputValue('#editor');let release,reached;const gate=new Promise(resolve=>{release=resolve;}),pending=new Promise(resolve=>{reached=resolve;});
  const handler=async route=>{reached();await gate;await route.fulfill({status:409,contentType:'application/json',body:'{"error":"模拟切换失败"}'});};await page.route('**/api/branch',handler);
  try{await page.selectOption('#branchSelect','feature');await pending;assert.equal(await page.locator('.layout').evaluate(node=>node.inert),true);await page.keyboard.insertText('DURING_SWITCH');assert.equal(await page.inputValue('#editor'),before);release();await page.waitForFunction(()=>!window.DitaApp.workspace.busy);assert.equal(await page.locator('.layout').evaluate(node=>node.inert),false);assert.equal(await page.inputValue('#editor'),before);}finally{release();await page.unroute('**/api/branch',handler);}
  await page.click('#visualButton');
 });
 const showRules=async()=>{if(!await page.locator('#footnotesPanel').isVisible())await page.click('#footnotesButton');await page.locator('.footnote-card').first().waitFor();await page.click('#noteRulesButton');await page.locator('.note-rule-part').first().waitFor();};
 await check('switching note rows preserves partial choices and closing offers to keep them',async()=>{
  await showRules();await page.selectOption('[aria-label="片段 1 适用范围"]','common');await page.locator('#noteRuleList button').nth(1).click();await page.click('#noteRuleCommon');await page.locator('#noteRuleList button').first().click();assert.equal(await page.inputValue('[aria-label="片段 1 适用范围"]'),'common');assert.match(await page.locator('#noteRuleStatus').innerText(),/未保存/);
  page.once('dialog',dialog=>dialog.dismiss());await page.click('#noteRulesClose');assert.equal(await page.locator('#noteRulesDialog').isVisible(),true);page.once('dialog',dialog=>dialog.accept());await page.click('#noteRulesClose');await page.locator('#noteRulesDialog').waitFor({state:'hidden'});
 });
 await check('pending rule saves freeze fields and row selection until the response settles',async()=>{
  await showRules();await page.selectOption('[aria-label="片段 1 适用范围"]','common');await page.click('#noteRuleSuggestions');let release,reached;const gate=new Promise(resolve=>{release=resolve;}),pending=new Promise(resolve=>{reached=resolve;});
  const handler=async route=>{if(route.request().method()==='PUT'){reached();await gate;}await route.continue();};await page.route('**/api/note-rules',handler);
  try{await page.click('#noteRuleSave');await pending;assert.equal(await page.locator('#noteRuleList button').first().isDisabled(),true);assert.equal(await page.locator('[aria-label="片段 1 适用范围"]').isDisabled(),true);assert.equal(await page.locator('#noteRulesClose').isDisabled(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#noteRulesDialog').isVisible(),true);release();await page.waitForFunction(()=>document.getElementById('noteRuleStatus').textContent.includes('已确认保存'));}finally{release();await page.unroute('**/api/note-rules',handler);}await page.click('#noteRulesClose');
 });
 await check('a slow rules read can be cancelled and a late response cannot reopen the window',async()=>{
  let release,reached,held=false;const gate=new Promise(resolve=>{release=resolve;}),pending=new Promise(resolve=>{reached=resolve;});const handler=async route=>{if(!held&&route.request().method()==='GET'){held=true;const response=await route.fetch();reached();await gate;await route.fulfill({response});}else await route.continue();};await page.route('**/api/note-rules',handler);
  try{await page.click('#noteRulesButton');await pending;await page.click('#noteRulesClose');assert.equal(await page.locator('#noteRulesDialog').isVisible(),false);const response=page.waitForResponse(r=>r.url().endsWith('/api/note-rules'));release();await response;}finally{release();await page.unroute('**/api/note-rules',handler);}assert.equal(await page.locator('#noteRulesDialog').isVisible(),false);
 });
 await check('short narrow windows keep delivery actions and menu bounds visible',async()=>{
  await page.setViewportSize({width:390,height:520});await page.click('#exportMenuButton');await page.locator('#exportModel:not(:disabled)').waitFor();
  const bounds=await page.locator('#modelExportForm > .footnote-dialog-actions').evaluate(node=>{const r=node.getBoundingClientRect();return {top:r.top,bottom:r.bottom,right:r.right,width:innerWidth,height:innerHeight};});assert.ok(bounds.top>=0&&bounds.bottom<=bounds.height&&bounds.right<=bounds.width,JSON.stringify(bounds));
  assert.ok(await page.locator('.delivery-dialog-content').evaluate(node=>node.scrollHeight>node.clientHeight));if(process.env.DITA_QA_SCREENSHOTS)await page.screenshot({path:path.join(process.env.DITA_QA_SCREENSHOTS,'workspace-delivery-compact.png')});await page.click('#modelExportCancel');
  await page.click('[data-menu=help]');const menu=await page.locator('#menuPopup').boundingBox();assert.ok(menu.x>=0&&menu.x+menu.width<=390&&menu.y+menu.height<=520);await page.keyboard.press('Escape');await page.setViewportSize({width:1366,height:900});
 });
 await check('failed file opens show a status instead of an unhandled page rejection',async()=>{
  await page.locator('#tabs [data-path="b.dita"] .close').click();await page.click('.view-tab[data-view=search]');await page.fill('#workspaceSearchInput','b.dita');
  const handler=route=>route.fulfill({status:404,body:'missing'});await page.route('**/api/file?path=b.dita',handler);await page.locator('.workspace-result').click();await page.waitForFunction(()=>document.getElementById('status').textContent.includes('missing'));await page.unroute('**/api/file?path=b.dita',handler);assert.equal(await page.evaluate(()=>window.DitaApp.state.activePath),'a.dita');
 });
 await check('project loading can be cancelled without a late response reopening the dialog',async()=>{
  let release,reached;const gate=new Promise(resolve=>{release=resolve;}),pending=new Promise(resolve=>{reached=resolve;});
  const handler=async route=>{const response=await route.fetch();reached();await gate;await route.fulfill({response});};await page.route('**/api/project',handler);
  try{await openWorkspaceTools(page); await page.click('#projectButton');await pending;assert.equal(await page.locator('#projectDialog').isVisible(),true);assert.equal(await page.locator('#projectModels').isDisabled(),true);await page.click('#projectClose');const response=page.waitForResponse(r=>r.url().endsWith('/api/project'));release();await response;assert.equal(await page.locator('#projectDialog').isVisible(),false);}finally{release();await page.unroute('**/api/project',handler);}
 });
 await check('project saves block duplicate submission and preserve the form after a failed write',async()=>{
  await openWorkspaceTools(page); await page.click('#projectButton');await page.locator('#projectModels:not(:disabled)').waitFor();const draft='M100\nM300\nM500';await page.fill('#projectModels',draft);
  let release,reached,count=0;const gate=new Promise(resolve=>{release=resolve;}),pending=new Promise(resolve=>{reached=resolve;});
  const handler=async route=>{if(route.request().method()!=='PUT')return route.continue();count++;reached();await gate;await route.fulfill({status:503,contentType:'application/json',body:'{"error":"模拟保存失败"}'});};await page.route('**/api/project',handler);
  try{await page.click('#projectForm button[type=submit]');await pending;assert.equal(await page.locator('#projectModels').isDisabled(),true);assert.equal(await page.locator('#projectClose').isDisabled(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#projectDialog').isVisible(),true);await page.locator('#projectForm').evaluate(form=>form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})));assert.equal(count,1);release();await page.waitForFunction(()=>document.getElementById('projectError').textContent.includes('模拟保存失败'));assert.equal(await page.inputValue('#projectModels'),draft);assert.equal(await page.locator('#projectModels').isDisabled(),false);}finally{release();await page.unroute('**/api/project',handler);}await page.click('#projectClose');
 });
 await check('a late project close event does not cancel the reopened model form',async()=>{
  await page.evaluate(()=>{document.getElementById('projectButton').click();document.getElementById('projectDialog').dispatchEvent(new Event('close'));});
  await page.locator('#projectModels:not(:disabled)').waitFor();
  assert.equal(await page.inputValue('#projectModels'),'M100\nM300');
  await page.click('#projectForm button[type=submit]');
  await page.waitForFunction(()=>!document.getElementById('projectDialog').open);
 });
 await check('a background project reload cannot rebase the open form onto an unseen external version',async()=>{
  const target=path.join(repo,'.dita-project.json'), base=await fs.readFile(target,'utf8');
  const external=JSON.stringify({schema:1,models:['M100','M300','M700']}), draft='M100\nM300\nM500';
  await openWorkspaceTools(page);await page.click('#projectButton');
  await page.locator('#projectModels:not(:disabled)').waitFor();await page.fill('#projectModels',draft);
  try{
   await fs.writeFile(target,external);
   await page.evaluate(()=>window.DitaApp.project.load());
   assert.deepEqual(await page.evaluate(()=>window.DitaApp.project.value.models),['M100','M300','M700']);
   const response=page.waitForResponse(r=>r.url().endsWith('/api/project')&&r.request().method()==='PUT');
   await page.click('#projectForm button[type=submit]');
   assert.equal((await response).status(),409);
   await page.locator('#projectError:not(:empty)').waitFor();
   assert.equal(await fs.readFile(target,'utf8'),external);
   assert.equal(await page.inputValue('#projectModels'),draft);
  }finally{
   if(await page.locator('#projectDialog').isVisible())await page.click('#projectClose');
   await fs.writeFile(target,base);await page.evaluate(()=>window.DitaApp.project.load());
  }
 });
 await check('automatic model discovery preserves unsaved entries with typos for correction',async()=>{
  await openWorkspaceTools(page);await page.click('#projectButton');
  await page.locator('#projectModels:not(:disabled)').waitFor();
  const draft='M100\nM300/B';await page.fill('#projectModels',draft);
  await page.click('#projectDiscover');
  await page.waitForFunction(()=>document.getElementById('projectError').textContent || document.getElementById('projectModels').value!=='M100\nM300/B');
  try{
   assert.equal(await page.inputValue('#projectModels'),draft);
   assert.match(await page.locator('#projectError').innerText(),/型号/);
  }finally{await page.click('#projectClose');}
 });
 await check('a slow background read cannot roll back a successful project save',async()=>{
  const target=path.join(repo,'.dita-project.json'), base=await fs.readFile(target,'utf8');
  await openWorkspaceTools(page);await page.click('#projectButton');
  await page.locator('#projectModels:not(:disabled)').waitFor();
  await page.fill('#projectModels','M100\nM700');
  let reached,release;
  const pending=new Promise(resolve=>{reached=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const handler=async route=>{
   if(route.request().method()!=='GET')return route.continue();
   const response=await route.fetch();reached();await gate;await route.fulfill({response});
  };
  await page.route('**/api/project',handler);
  const loading=page.evaluate(()=>window.DitaApp.project.load());
  try{
   await pending;await page.click('#projectForm button[type=submit]');await page.locator('#projectDialog').waitFor({state:'hidden'});
   release();await loading;
   assert.deepEqual(await page.evaluate(()=>window.DitaApp.project.value.models),['M100','M700']);
   assert.equal(await page.evaluate(()=>window.DitaApp.project.expectedContent),await fs.readFile(target,'utf8'));
  }finally{
   release();await page.unroute('**/api/project',handler);
   await fs.writeFile(target,base);await page.evaluate(()=>window.DitaApp.project.load());
  }
 });
 await check('a late delivery close event does not cancel the reopened snapshot',async()=>{
  await page.evaluate(()=>{document.getElementById('exportMenuButton').click();document.getElementById('modelExportDialog').dispatchEvent(new Event('close'));});
  await page.locator('#exportModel:not(:disabled)').waitFor();
  assert.ok(await page.locator('#exportModel option[value="M100"]').count());
  await page.click('#modelExportCancel');
 });
 await check('a failed configuration load after a real branch switch cannot reuse the previous model list',async()=>{
  execFileSync('git',['add','.'],{cwd:repo,stdio:'ignore'});execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','reviewed note rules'],{cwd:repo,stdio:'ignore'});
  const handler=route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"模拟配置读取失败"}'});await page.route('**/api/project',handler);
  try{await page.selectOption('#branchSelect','feature');await page.waitForFunction(()=>!window.DitaApp.workspace.busy&&window.DitaApp.state.currentBranch==='feature');assert.deepEqual(await page.evaluate(()=>window.DitaApp.project.value.models),[]);assert.equal(await page.evaluate(()=>window.DitaApp.project.expectedContent),null);await openWorkspaceTools(page); await page.click('#projectButton');await page.waitForFunction(()=>document.getElementById('projectError').textContent.includes('模拟配置读取失败'));assert.equal(await page.inputValue('#projectModels'),'');assert.equal(await page.locator('#projectForm button[type=submit]').isDisabled(),true);await page.click('#projectClose');}finally{await page.unroute('**/api/project',handler);}
  await openWorkspaceTools(page); await page.click('#projectButton');await page.locator('#projectModels:not(:disabled)').waitFor();assert.equal(await page.inputValue('#projectModels'),'M100\nM300');await page.click('#projectClose');
 });
 assert.deepEqual(errors,[]);assert.equal(await fs.readFile(path.join(repo,'a.dita'),'utf8'),source);
});
