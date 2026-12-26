import {open,sleep,rect,sc,put,read,TYPE,errs,shot,step,drawing,path,file} from './h.mjs';
import {rmSync,readdirSync} from 'node:fs';
const d=await open({mode:'app'});
const types=async(t)=>(await d.elements(t)).map(e=>e.type).join();
const start=async(n)=>{await d.add({title:'Note',type:'text/x-markdown',text:`intro\n\n{{${n}}}`}); await drawing(d,n,[]); await d.synced(); await d.openNote(n); await d.edit(n); await d.draw('rectangle',300,300,100,80); await d.waitSave(n,1); await sleep(500)};
for(const act of ['click','scroll','none']) await step(act,async()=>{
  const n='E'+act; await start(n);
  const s=JSON.parse(read(d,n)); s.elements.push(rect({id:'outside',type:'diamond',x:600,y:300})); put(d,n,JSON.stringify(s));
  await d.w.evaluate(()=>$tw.syncer.syncFromServer()); await sleep(2000);
  const got=await types(n);
  if(act==='click'){await d.draw('selection',800,550,0,0)} if(act==='scroll'){await d.page.mouse.move(700,500);await d.page.mouse.wheel(0,100)}
  await sleep(1500); if(act==='click') await shot(d,'verify-outside-edit-editor');
  await d.done(); await d.synced(); await sleep(500);
  console.log(act,'pulled',got,'after',await types(n),'disk',JSON.parse(read(d,n)).elements.map(e=>e.type).join());
  if(act==='click') {await d.openNote(n); await sleep(1500); await shot(d,'verify-outside-edit-click')}
});
for(const act of ['delete','rename']) await step(act,async()=>{
  const n=act==='delete'?'Gone':'Old'; await start(n);
  if(act==='delete') await d.w.evaluate((n)=>$tw.wiki.deleteTiddler(n),n);
  else await d.w.evaluate((n)=>{const t=$tw.wiki.getTiddler(n); $tw.wiki.addTiddler(new $tw.Tiddler(t,{title:'Renamed'})); $tw.wiki.deleteTiddler(n)},n);
  await sleep(1500);
  await d.draw('ellipse',500,300,100,80); await sleep(1500); await d.done(); await d.synced(); await sleep(800);
  const f=await d.get(n); console.log(act,'revived type',f?.type,'len',f?.text?.length,d.disk(n).map(x=>x.file), act==='rename'?await types('Renamed'):'');
  await d.reload(); await d.openNote('Note'); await sleep(1500); await shot(d,act==='delete'?'verify-deleted-drawing':'verify-renamed-drawing',{x:200,y:30,width:850,height:500});
});
await d.close(); process.exit(0);
