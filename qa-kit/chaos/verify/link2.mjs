import {open,sleep,TYPE,errs,shot,step,drawing} from './h.mjs';
const d=await open({mode:'app'});
const stubbed=[];
await d.context.route('https://example.invalid/**',r=>{stubbed.push(r.request().url());return r.fulfill({contentType:'text/html',body:'<h1 style="font:40px sans-serif">Some other web site</h1>'})});
await step('ui',async()=>{
  await drawing(d,'D',[]); await d.openNote('D'); await d.edit('D');
  await d.draw('rectangle',300,300,200,120); await sleep(300);
  await d.page.keyboard.press('Control+k'); await sleep(500); await d.page.keyboard.type('https://example.invalid/page'); await d.page.keyboard.press('Enter'); await sleep(1200); await d.done(); await d.synced();
  await d.note('D').locator('.tiddly-excalidraw-preview svg a').first().waitFor();
  await shot(d,'verify-link-click-1');
  const b=await d.note('D').locator('.tiddly-excalidraw-preview svg').boundingBox();
  await d.page.mouse.click(b.x+17,b.y+b.height/2); await sleep(2000);
  console.log(JSON.stringify(d.page.frames().map(f=>f.url().slice(0,60))),stubbed.length);
  await shot(d,'verify-link-click-2');
  console.log(errs(d,200));
});
await d.close(); process.exit(0);
