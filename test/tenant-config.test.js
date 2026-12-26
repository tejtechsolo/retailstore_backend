import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
test("tenant configuration creates separate private keys and never overwrites",async()=>{
 const folder=await mkdtemp(join(tmpdir(),"tenant-env-"));
 try{
 const env={...process.env,SUPER_ADMIN_EMAIL:"owner@example.invalid",ADMIN_NAME:"Owner",WEB_ORIGIN:"https://example.invalid",MONGODB_URI:"mongodb://127.0.0.1:27017/store_a?replicaSet=rs0"};
 const make=file=>spawnSync(process.execPath,["scripts/create-tenant-env.mjs",file],{env});
 const a=join(folder,"a.env"),b=join(folder,"b.env");
 assert.equal(make(a).status,0);
 assert.equal(make(b).status,0);
 assert.equal((await stat(a)).mode&0o777,0o600);
 const first=await readFile(a,"utf8"),second=await readFile(b,"utf8");
 assert.notEqual(first.match(/TENANT_ID=(.*)/)[1],second.match(/TENANT_ID=(.*)/)[1]);
 assert.notEqual(first.match(/AUDIT_SECRET=(.*)/)[1],second.match(/AUDIT_SECRET=(.*)/)[1]);
 assert.notEqual(make(a).status,0);
 assert.equal(await readFile(a,"utf8"),first);
 }finally{await rm(folder,{recursive:true,force:true})}
});
