import {open,sleep,rect,errs,drawing} from './h.mjs';
const d=await open({mode:'app'});
await drawing(d,'D',[rect()]); await d.openNote('D'); await d.edit('D');
const a=await d.w.evaluate(()=>document.activeElement.tagName); await d.page.keyboard.press('r'); await sleep(300);
console.log(a,'rect tool after R',await d.overlay().locator('[data-testid="toolbar-rectangle"]').isChecked());
await d.close(); process.exit(0);
