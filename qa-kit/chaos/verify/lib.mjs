import {open,sleep,rect,sc,TYPE,errs,shot,step,drawing,path} from './h.mjs';
import {readFileSync} from 'node:fs';
const d=await open({mode:'app'});
const LIB='$:/config/tiddly-excalidraw/library';
const item=(id)=>({id,status:'unpublished',created:1,elements:[rect({id:'e'+id})]});
const ids=async()=>{try{return JSON.parse((await d.get(LIB)).text).libraryItems.map(i=>i&&i.id)}catch{return 'none'}};
await drawing(d,'D',[rect()]);
for(const [n,bad] of [['null',null],['noelements',{id:'Z',status:'unpublished',created:1}]]) await step(n,async()=>{
  await d.add({title:LIB,type:'application/json',text:JSON.stringify({type:'excalidrawlib',version:2,libraryItems:[item('A'),item('B'),bad]})}); await d.synced();
  d.errors.length=0; await d.openNote('D'); await d.edit('D'); await sleep(1500);
  console.log(n,'ids after open',JSON.stringify(await ids()),errs(d,100).slice(0,2));
  await d.overlay().locator('.sidebar-trigger, [title^="Library"]').first().click(); await sleep(800);
  if(n==='null') await shot(d,'verify-library-wiped');
  await d.reload();
});
await step('export',async()=>{
  d.handlers['x']=null;
  d.handlers['save_drawing_export']=async()=>{throw new Error('No space left on device')};
  let got=[];
  await drawing(d,'E',[rect()]); await d.openNote('E'); await d.edit('E');
  for(const f of ['PNG','SVG']){ d.errors.length=0; d.calls.length=0;
    await d.overlay().locator('[data-testid="main-menu-trigger"]').click(); await d.overlay().getByText(`Export ${f}…`).click(); await sleep(1500);
    console.log(f,d.calls.includes('save_drawing_export'),'visible error',await d.w.getByText(/failed|could not|No space/i).count(),errs(d,100));
    if(f==='PNG') await shot(d,'verify-export-silent');
  }
  await d.done();
  delete d.handlers['save_drawing_export'];
  d.handlers['save_drawing_export']=async(a)=>{got.push(a);return null};
  await drawing(d,'Far',[rect(),rect({id:'f2',x:40000,y:40000})]); await d.openNote('Far'); await d.edit('Far'); d.errors.length=0;
  await d.overlay().locator('[data-testid="main-menu-trigger"]').click(); await d.overlay().getByText('Export PNG…').click(); await sleep(3000);
  console.log('far png asked save',got.length,errs(d,100)); await d.done();
  got=[];
  await drawing(d,'N',[{...rect({id:'t',type:'text',width:200,height:25,backgroundColor:'transparent'}),text:'Total:\u00a0100\u00a0km',originalText:'Total:\u00a0100\u00a0km',fontSize:20,fontFamily:5,textAlign:'left',verticalAlign:'top',containerId:null,lineHeight:1.25,autoResize:true}]);
  await d.openNote('N'); await d.edit('N');
  await d.overlay().locator('[data-testid="main-menu-trigger"]').click(); await d.overlay().getByText('Export SVG…').click(); await sleep(3000);
  const a=got[0]; console.log('svg args keys',a&&Object.keys(a));
  const bytes=a&&Object.values(a).find(v=>Array.isArray(v)||v instanceof Uint8Array||(typeof v==='object'&&v));
  const str=JSON.stringify(a); 
  let svg=bytes?Buffer.from(Object.values(bytes)).toString('utf8'):null;
  if(a) svg=Buffer.from(a.dataBase64,'base64').toString();
  if(!svg?.includes('<svg')) console.log(str.slice(0,300));
  else { console.log('nbsp entity',svg.includes('&nbsp;'), await d.w.evaluate(s=>new DOMParser().parseFromString(s,'image/svg+xml').querySelector('parsererror')?.textContent.slice(0,120)??'parses',svg));
    const {writeFileSync}=await import('node:fs'); writeFileSync('nbsp.svg',svg);
    const p=await d.context.newPage(); await p.goto('file://'+process.cwd()+'/nbsp.svg'); await p.screenshot({path:'/tmp/qa-kit/chaos/shots/verify-export-nbsp-before.png'}); await p.close(); }
});
await d.close(); process.exit(0);
