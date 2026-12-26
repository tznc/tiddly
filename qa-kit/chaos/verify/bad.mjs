import {open,sleep,rect,sc,put,read,errs,shot,step,TYPE} from './h.mjs';
const d=await open({mode:'app'});
const three=[rect(),rect({id:'r2',x:260}),rect({id:'r3',x:510})];
const cases={textnone:rect({id:'t',type:'text',y:200}),linenull:rect({id:'l',type:'line',points:[null,null],y:200}),freedraw:rect({id:'f',type:'freedraw',y:200}),arrow:rect({id:'a',type:'arrow',y:200}),elnull:null,numlink:rect({id:'n',y:200,link:42}),groups:rect({id:'g',y:200,groupIds:null}),numtext:rect({id:'nt',type:'text',y:200,text:5})};
const orig={};
for(const [k,v] of Object.entries(cases)) put(d,k,orig[k]=sc([...three,v]));
put(d,'fnull',orig.fnull=sc(three,{},{x:null}));
await d.reload();
for(const k of (process.argv[2]?process.argv[2].split(','):Object.keys(orig))) await step(k,async()=>{
  d.errors.length=0;
  await d.openNote(k); await sleep(900);
  const pv=await d.note(k).locator('.tiddly-excalidraw-preview').evaluate(e=>[!!e.querySelector('svg'),e.innerText.slice(0,80)]);
  const red=await d.w.getByText('Internal JavaScript Error').count(); if(red) await d.w.getByText('close',{exact:true}).first().click();
  if(k==='textnone') await shot(d,'verify-broken-element-preview',{x:200,y:30,width:850,height:380});
  await d.note(k).locator('.tiddly-excalidraw-edit').click(); await sleep(2000);
  const loading=await d.w.getByText('Loading scene').count(), done=await d.overlay().locator('.tiddly-excalidraw-done').count(), canvas=await d.overlay().locator('canvas').count();
  if(k==='textnone') await shot(d,'verify-editor-loading-forever');
  let changed=null;
  if(done&&canvas){ await d.draw('ellipse',300,300,80,60); await sleep(1500); await d.done(); await d.synced(); changed=read(d,k)!==orig[k]; }
  else if(done){await d.done()}
  console.log(k,JSON.stringify({pv,red,loading,done,canvas,changed}),errs(d,110).slice(0,3));
  await d.reload();
});
await d.close(); process.exit(0);
