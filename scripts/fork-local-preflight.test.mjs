import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { activeMarker, check } from "./fork-local-preflight.mjs";
test("refuses live marker and leaves stale marker untouched", t => {
 const root=mkdtempSync(path.join(tmpdir(),"ao-preflight-"));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(path.join(root,"logs"));
 writeFileSync(path.join(root,"logs","desktop-run.json"),JSON.stringify({pid:123,startedAt:"now"}));
 assert.equal(activeMarker(root,()=>true),123);
 assert.equal(activeMarker(root,()=>false),null);
});
test("port check allows both free listeners, refuses either occupied", async () => {
 assert.equal(await check("root",3579,()=>null,async()=>false),null);
 assert.match(await check("root",3579,()=>null,async host=>host==="::1"),/3579 is occupied/);
 assert.match(await check("root",3579,()=>42,async()=>{throw Error("must not probe")}),/Quit Orchestrator Completely/);
});
