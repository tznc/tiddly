import {open,sleep,rect,sc,TYPE,errs,shot,step,drawing} from './h.mjs';
import {createServer} from 'node:http';
const hits=[];
const s=createServer((q,a)=>{hits.push(q.url.slice(0,60)); if(q.url.startsWith('/form')){a.setHeader('content-type','text/html');return a.end('<h2>remote page</h2><script>let r="blocked";try{if(window.parent.__TW_TAURI_BRIDGE__||window.top.__TW_TAURI_BRIDGE__)r="reached"}catch(e){}fetch("/ran?bridge="+r)</script>')} a.statusCode=404;a.end()}).listen(0,'127.0.0.1');
await new Promise(r=>s.on('listening',r)); const U=`http://127.0.0.1:${s.address().port}`;
const d=await open({mode:'app'});
await step('view',async()=>{
  const img=rect({id:'i',type:'image',fileId:'f1',status:'saved',scale:[1,1],y:200});
  await d.add({title:'V',type:TYPE,text:sc([rect({backgroundColor:`url(${U}/fill.svg#a)`}),img],{viewBackgroundColor:'#ffffff'},{f1:{id:'f1',mimeType:'image/png',dataURL:U+'/track.png',created:1}})});
  await d.openNote('V'); await sleep(2500); console.log('view-only hits',hits,'overlay',await d.overlay().count());
});
for(const [n,html] of [['plain','<h3>Session expired. Sign in again</h3><input placeholder="email"><br><input type="password" placeholder="password"><br><button>Sign in</button>'],['refresh',`<meta http-equiv="refresh" content="0;url=${U}/form.html">`]]) await step(n,async()=>{
  hits.length=0;
  await d.add({title:'I'+n,type:TYPE,text:sc([rect({type:'iframe',width:420,height:300,backgroundColor:'transparent',customData:{generationData:{status:'done',html}}})])});
  await d.openNote('I'+n); await sleep(1500); console.log(n,'before edit hits',[...hits]);
  await d.edit('I'+n); await sleep(2500); console.log(n,'after edit hits',hits,await d.overlay().locator('iframe').evaluateAll(f=>f.map(x=>x.getAttribute('sandbox'))));
  if(n==='plain') await shot(d,'verify-iframe'); await d.done();
});
await d.close(); s.close(); process.exit(0);
