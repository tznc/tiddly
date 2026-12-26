import {open,sleep,rect,sc,TYPE,errs,shot,step,drawing,path} from './h.mjs';
import {readFileSync} from 'node:fs';
const d=await open({mode:'app'});
const inner=(t)=>d.note(t).locator('.tc-tiddler-body').innerText().catch(()=>d.note(t).innerText());
if(!process.argv[2]) await step('table',async()=>{
  const md='intro\n\n| a | b |\n| --- | --- |\n| one | two |\n\nend';
  await d.add({title:'T',type:'text/x-markdown',text:md}); await d.openNote('T'); await sleep(1500);
  await shot(d,'verify-table-original');
  await d.note('T').locator('.ProseMirror td').first().click(); await d.page.keyboard.press('End');
  await d.note('T').locator('button[aria-label="Drawing"]').click(); await sleep(2500); await d.synced();
  console.log('T',JSON.stringify((await d.get('T')).text), JSON.stringify(readFileSync(path(d,'T.tid'),'utf8').split('\n\n').slice(1).join('\n\n')));
  await d.reload(); await d.openNote('T'); await sleep(1500); await shot(d,'verify-table-destroyed');
  await d.add({title:'T2',type:'text/x-markdown',text:md}); await d.openNote('T2'); await sleep(1500);
  await d.note('T2').locator('.ProseMirror td').first().click(); await d.page.keyboard.press('End'); await d.page.keyboard.type(' /draw'); await sleep(500); await d.page.keyboard.press('Enter'); await sleep(2500);
  console.log('slash',JSON.stringify((await d.get('T2')).text));
});
await drawing(d,'D',[rect()]);
if(!process.argv[2]) await step('wikilink',async()=>{
  await d.add({title:'W',type:'text/x-markdown',text:'| a |\n| --- |\n| x<br>y |\n\n![[D.excalidraw]]\n\n- {{D}}\n\n![[D]]\n'}); await d.openNote('W'); await sleep(2000);
  console.log('W',JSON.stringify(await inner('W')),'svgs',await d.note('W').locator('.tiddly-excalidraw-preview svg').count(),'edit btn',await d.note('W').getByRole('button',{name:'Edit',exact:true}).count(), 'PM',await d.note('W').locator('.ProseMirror').count()); await shot(d,'verify-wikilink-view');
});
if(!process.argv[2]) await step('rename',async()=>{
  await d.add({title:'R',type:'text/vnd.tiddlywiki',text:'{{D2}}\n\n<$excalidraw tiddler="D2"/>'}); await drawing(d,'D2',[rect()]);
  await d.openNote('D2'); await d.note('D2').locator('.tc-title, [class*="tc-title"]').first().click(); await sleep(500);
  await d.page.keyboard.press('Control+a'); await d.page.keyboard.type('Network map'); await d.page.keyboard.press('Enter'); await sleep(1500);
  console.log('exists', await d.get('D2')!==null, await d.get('Network map')!==null, JSON.stringify((await d.get('R')).text));
  await d.openNote('R'); await sleep(1500); await shot(d,'verify-rename'); console.log('R',JSON.stringify(await inner('R')));
  // control: an ordinary note transclusion
  await d.add({title:'Plain',type:'text/vnd.tiddlywiki',text:'hello'}); await d.add({title:'R2',type:'text/vnd.tiddlywiki',text:'{{Plain}}'}); await d.openNote('Plain'); await d.note('Plain').locator('[class*="tc-title"]').first().click(); await sleep(500);
  await d.page.keyboard.press('Control+a'); await d.page.keyboard.type('Plain renamed'); await d.page.keyboard.press('Enter'); await sleep(1500);
  console.log('control R2',JSON.stringify((await d.get('R2')).text), await d.get('Plain renamed')!==null);
});
if(!process.argv[2]) await step('links',async()=>{
  const q='He said "x"';
  await d.add({title:q,type:'text/x-markdown',text:'q'}); await drawing(d,'Q',[]); await d.openNote('Q'); await d.edit('Q'); await d.draw('rectangle',300,300,200,120); await sleep(300);
  await d.page.keyboard.press('Control+k'); await sleep(500); await d.page.keyboard.type('#'+q); await d.page.keyboard.press('Enter'); await sleep(1500); await d.done(); await d.synced();
  console.log('stored',(await d.elements('Q')).map(e=>e.link));
  await d.note('Q').locator('.tiddly-excalidraw-preview svg a').first().waitFor();
  const b=await d.note('Q').locator('.tiddly-excalidraw-preview svg').boundingBox(); await d.page.mouse.click(b.x+17,b.y+b.height/2); await sleep(1500);
  console.log('story',await d.w.evaluate(()=>$tw.wiki.getTiddlerList('$:/StoryList'))); await shot(d,'verify-quote-link');
});
await step('stale/backlinks',async()=>{
  await d.add({title:'Target note',type:'text/x-markdown',text:'t'}); await d.synced();
  await drawing(d,'L',[rect({link:'#Target note'})]); await d.synced(); await d.openNote('Target note'); await sleep(1000);
  await d.page.getByText('Backlinks').first().click().catch(e=>console.log('tab',e.message.slice(0,80))); await sleep(1500);
  console.log('backlinks',await d.w.evaluate(()=>$tw.wiki.getTiddlerBacklinks('Target note')),'graph',JSON.stringify(await d.rust.invoke('graph_network',{}).catch(e=>String(e))).slice(0,500));
  await shot(d,'verify-backlinks');
  await d.note('Target note').locator('[class*="tc-title"]').first().click(); await sleep(500); await d.page.keyboard.press('Control+a'); await d.page.keyboard.type('Renamed target'); await d.page.keyboard.press('Enter'); await sleep(1500);
  console.log('link after rename',(await d.elements('L')).map(e=>e.link), await d.get('Renamed target')!==null);
  await d.openNote('L'); await d.note('L').locator('.tiddly-excalidraw-preview svg a').first().waitFor();
  const b=await d.note('L').locator('.tiddly-excalidraw-preview svg').boundingBox(); await d.page.mouse.click(b.x+b.width/2,b.y+b.height/2); await sleep(1500); await shot(d,'verify-stale-link');
});
await d.close(); process.exit(0);
