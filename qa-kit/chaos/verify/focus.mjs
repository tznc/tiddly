import {open,sleep,TYPE,errs,shot,step,drawing,path} from './h.mjs';
import {readFileSync} from 'node:fs';
const d=await open({mode:'app'});
const active=()=>d.w.evaluate(()=>document.activeElement.tagName+'.'+String(document.activeElement.className).slice(0,30));
const fresh=async(n)=>{await d.add({title:n,type:'text/x-markdown',text:'intro'}); await d.openNote(n); const t=await d.insertDrawing(n); await sleep(600); await d.edit(n); return t};
for(const [n,keys] of [['L',['r','o','a']],['B',['Backspace']],['U',['Control+z']],['S',['Control+a','x']]]) await step(n,async()=>{
  await fresh(n); const a=await active();
  const tool=async()=>d.overlay().locator('[data-testid="toolbar-rectangle"]').isChecked();
  for(const k of keys) await d.page.keyboard.press(k);
  await sleep(300); const rectSel=await tool();
  await d.done(); await d.synced(); await sleep(500);
  console.log(n,a,'rectTool',rectSel,JSON.stringify((await d.get(n)).text),JSON.stringify(readFileSync(path(d,n+'.tid'),'utf8').split('\n\n').slice(1).join('\n\n')));
  if(n==='L') await shot(d,'verify-keys-into-note');
});
await step('ctrlN',async()=>{
  await drawing(d,'D',[]); await d.openNote('D'); await d.edit('D'); await d.draw('rectangle'); await d.page.keyboard.press('Control+n'); await sleep(1000);
  await d.page.keyboard.type('rodl'); await sleep(800);
  console.log('ctrlN active',await active(), await d.w.evaluate(()=>[$tw.wiki.filterTiddlers('[list[$:/StoryList]]'), [...document.querySelectorAll('.tc-tiddler-frame input,.tc-tiddler-frame textarea')].map(i=>i.value)]));
  await shot(d,'verify-ctrl-n-behind'); await d.done(); await sleep(1500); await shot(d,'verify-ctrl-n-behind-after-done');
  console.log('titles', await d.w.evaluate(()=>$tw.wiki.filterTiddlers('[all[tiddlers]!is[system]]')));
});
await step('ctrlK',async()=>{
  await d.openNote('D'); await d.edit('D'); await d.page.keyboard.press('Control+k'); await sleep(800);
  console.log('palette over editor', await d.w.locator('[cmdk-input]').count()); await d.page.keyboard.press('Escape'); await d.page.keyboard.press('Alt+n'); await sleep(800);
  console.log('after alt+n', await d.w.evaluate(()=>$tw.wiki.filterTiddlers('[is[draft]]')));
  await d.done();
});
await step('theme',async()=>{
  await d.reload(); await d.openNote('D'); await d.edit('D'); await d.page.emulateMedia({colorScheme:'dark'}); await sleep(1500);
  console.log('dark',await d.w.evaluate(()=>[document.documentElement.classList.contains('dark'), !!document.querySelector('.tiddly-excalidraw-overlay .theme--dark')]));
  await shot(d,'verify-theme'); await d.done(); await d.page.emulateMedia({colorScheme:'light'});
});
await step('libhide',async()=>{
  await d.openNote('D'); await d.edit('D'); await d.overlay().locator('.sidebar-trigger, [title^="Library"]').first().click(); await sleep(800);
  await shot(d,'verify-library-hides-done');
  console.log('done click', await d.overlay().locator('.tiddly-excalidraw-done').click({timeout:3000}).then(()=>'ok').catch(e=>e.message.split('\n').find(l=>/intercepts|visible/.test(l))));
});
await d.close(); process.exit(0);
