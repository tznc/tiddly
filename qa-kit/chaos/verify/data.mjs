import {open,sleep,rect,sc,put,read,file,errs,shot,step} from './h.mjs';
const d=await open({mode:'app'});
const full=sc([rect(),rect({id:'r2',x:260}),rect({id:'r3',x:520})]);
const files={Conflict:'<<<<<<< HEAD\n'+full+'\n=======\n'+full+'\n>>>>>>> theirs\n',Truncated:full.slice(0,-30),Bom:'\ufeff'+full,
 Custom:sc([rect({customData:{note:'KEEP'}}),rect({id:'u',type:'hexagon',x:300})],{viewBackgroundColor:'#ffffff',gridSize:20,gridStep:10,gridModeEnabled:true},{},{myTopKey:'keep me'}),
 Plain:sc([rect()],{viewBackgroundColor:'#ffffff'})};
for(const [k,v] of Object.entries(files)) put(d,k,v);
await d.reload();
for(const k of Object.keys(files)) await step(k,async()=>{
  await d.openNote(k); await sleep(1200);
  const view=await d.note(k).locator('.tiddly-excalidraw-preview').innerText().catch(()=>'?');
  const m0=(await d.get(k))?.modified;
  if(k==='Bom') await shot(d,'verify-unreadable-shown-empty',{x:200,y:30,width:850,height:380});
  await d.edit(k); await sleep(500); await d.done(); await d.synced(); await sleep(800);
  const after=read(d,k);
  console.log(k,JSON.stringify({view:view.slice(0,60),before:files[k].length,after:after.length,same:after===files[k],m0,m1:(await d.get(k))?.modified}));
  if(k==='Custom') console.log(after.replace(/\s+/g,' '));
});
// grid
await step('grid',async()=>{
  await d.add({title:'G',type:'application/vnd.excalidraw+json',text:sc([rect()])}); await d.openNote('G'); await d.edit('G');
  await d.draw('ellipse',300,300,80,80); await d.page.keyboard.press("Control+Quote"); await sleep(1200);
  await d.shot('verify-grid-on'); await d.done(); await d.synced();
  console.log('saved appState',JSON.stringify(JSON.parse(read(d,'G')).appState));
  await d.edit('G'); await d.shot('verify-grid-reopened'); await d.done();
});
console.log(errs(d));
await d.close(); process.exit(0);
