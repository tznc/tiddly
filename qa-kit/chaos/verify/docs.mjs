import {open,sleep,rect,sc,TYPE,errs,shot,step,drawing} from './h.mjs';
const d=await open({mode:'app'});
await drawing(d,'D',[rect()]);
await d.add({title:'Doc',type:'text/vnd.tiddlywiki',text:'See the picture.\n\n{{D}}\n\nThe end.'});
await d.add({title:'Wid',type:'text/vnd.tiddlywiki',text:'<$excalidraw tiddler="D"/>'});
const menu=async(t)=>{await d.openNote(t); await sleep(800); await d.note(t).locator('.tc-titlebar button').last().click(); await sleep(600); await d.shot('verify-menu')};
for(const [t,name] of [['Doc','docs-json'],['Wid','docs-crash']]) await step(t,async()=>{
  d.errors.length=0; await menu(t); await d.page.mouse.click(698,497); await sleep(3000); await shot(d,'verify-'+name);
  console.log(t,JSON.stringify((await d.w.locator('[role=dialog]').last().innerText().catch(()=>'?')).slice(0,300)),errs(d,150)); await d.reload();
});
await step('renderText',async()=>{
  console.log(await d.w.evaluate(()=>['renderText','renderTiddler'].map(f=>{try{return f==='renderText'?$tw.wiki.renderText('text/html','text/vnd.tiddlywiki','{{D}}').slice(0,100):$tw.wiki.renderTiddler('text/html','Doc').slice(0,100)}catch(e){return f+': '+e.message}})));
});
if(0) await step('export',async()=>{
  let req; d.handlers['docs_export']=async(a)=>{req=a;return null};
  await menu('Doc'); await d.page.mouse.click(694,467); await sleep(1500); const b=d.w.locator('[role=dialog] button').filter({hasText:/^Export/}).last(); await b.click(); await sleep(2000);
  console.log('docs_export',JSON.stringify(req).slice(0,600));
});
await d.close(); process.exit(0);
