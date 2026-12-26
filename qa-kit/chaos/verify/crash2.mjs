import {open,sleep,rect,sc,put,errs,shot,step,TYPE} from './h.mjs';
for(const [k,els] of [['good',[rect()]],['elnull',[rect(),null]],['numlink',[rect({link:42})]]]) await step(k,async()=>{
  const d=await open({mode:'app'});
  const probe=async(label)=>{ await d.w.locator('body').click({position:{x:600,y:600}}); await d.page.keyboard.press('Control+k'); await sleep(1500);
    console.log(label,'input',await d.w.locator('[cmdk-input]').count(), 'redbox', await d.w.getByText('Internal JavaScript Error').count(), errs(d,160)); };
  put(d,'Bad',sc(els)); await d.reload(); await sleep(1500);
  console.log('text loaded', ((await d.get('Bad'))?.text||'').length);
  await probe(k);
  if(k==='elnull') await shot(d,'verify-palette-crash');
  if(k==='good') {await d.page.keyboard.press('Escape')}
  await d.close();
});
process.exit(0);
