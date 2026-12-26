// Interactive probe: node probe.mjs <script.mjs exporting default async (bed)=>{}>
import { createBed } from "./lib.mjs";
const bed = await createBed({ tag: "probe" });
try { await bed.reset(); await (await import(process.argv[2])).default(bed); }
catch (e) { console.log("ERR", e.message.slice(0, 1500)); }
finally { console.log("problems", JSON.stringify(bed.problems.slice(0, 8))); await bed.close(); }
