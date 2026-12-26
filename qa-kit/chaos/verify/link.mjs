import {open,sleep,rect,sc,TYPE,errs,shot,step,drawing} from './h.mjs';
const mode=process.argv[2]||'app';
const d=await open({mode});
const stubbed=[];
await d.context.route('https://example.invalid/**',r=>{stubbed.push(r.request().url());return r.fulfill({contentType:'text/html',body:'<h1>Some other web site</h1>'})});
await step('ui',async()=>{
  await drawing(d,'D',[]); await d.openNote('D'); await d.edit('D');
  await d.draw('rectangle',300,300,200,120); await sleep(300);
  await d.page.keyboard.press('Control+k'); await sleep(500); await d.page.keyboard.type('https://example.invalid/page'); await d.page.keyboard.press('Enter'); await sleep(1200); await d.done(); await d.synced();
  console.log('saved link',(await d.elements('D')).map(e=>e.link));
});
for(const [name,link] of [['ui',null],['js','javascript:window.__x=1'],['data','data:text/html,x'],['rel','Meeting notes'],['bare','google.com']]) await step(name,async()=>{
  if(link){ await d.add({title:'D',type:TYPE,text:sc([rect({link})])}); }
  await d.openNote('D'); await d.note('D').locator('.tiddly-excalidraw-preview svg a').first().waitFor();
  if(name==='ui') await shot(d,'verify-link-click-1');
  const a=d.note('D').locator('.tiddly-excalidraw-preview svg a').first();
  const href=await a.evaluate(e=>e.getAttribute('href')+'|'+e.getAttribute('target'));
  const b=await d.note('D').locator('.tiddly-excalidraw-preview svg').boundingBox();
  await d.page.mouse.click(b.x+b.width/2,b.y+b.height/2); await sleep(1500);
  const frame=d.page.frames().map(f=>f.url().replace(/127.0.0.1:\d+/,'H'));
  console.log(name,href,JSON.stringify(frame));
  if(name==='ui') await shot(d,'verify-link-click-2');
  d.errors.length&&console.log(errs(d,120)); d.errors.length=0;
  if(mode==='app'){await d.reload()} else {await d.page.goto(d.page.url().includes('index.html')?d.page.url():'about:blank')}
});
console.log('stubbed',stubbed.length);
await d.close(); process.exit(0);
