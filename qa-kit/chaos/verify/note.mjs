import {open,sleep} from './h.mjs';
import {createServer} from 'node:http';
const hits=[]; const s=createServer((q,a)=>{hits.push(q.url);a.setHeader('content-type','text/html');a.end('<h2>remote</h2>')}).listen(0,'127.0.0.1'); await new Promise(r=>s.on('listening',r)); const U=`http://127.0.0.1:${s.address().port}`;
const d=await open({mode:'app'});
await d.add({title:'N',type:'text/vnd.tiddlywiki',text:`<img src="${U}/i.png"/>\n\n<iframe src="${U}/frame.html"></iframe>`});
await d.openNote('N'); await sleep(2500);
console.log(hits, await d.note('N').locator('iframe').evaluateAll(f=>f.map(x=>x.getAttribute('sandbox'))));
await d.close(); s.close(); process.exit(0);
