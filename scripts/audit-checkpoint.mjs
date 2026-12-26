import "dotenv/config";
import mongoose from "mongoose";
import { createHmac, timingSafeEqual } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { AuditEvent } from "../src/models/audit-event.js";
import { AuditHead } from "../src/models/audit-head.js";
import { inspectChain,signingKey,genesis } from "../src/services/audit-integrity.js";
import { runTransaction } from "../src/services/transactions.js";
const [, , output, previous]=process.argv;
if(!output || !mongoose.isObjectIdOrHexString(process.env.TENANT_ID) || !signingKey())throw Error("Supply an external checkpoint destination and deployment configuration");
const tenantId=new mongoose.Types.ObjectId(process.env.TENANT_ID);
const scope={tenantId};
const sign=x=>createHmac("sha256",signingKey()).update("audit-checkpoint/v1\n"+JSON.stringify([x.tenantId,x.sequence,x.digest,x.createdAt,x.legacy])).digest("hex");
await mongoose.connect(process.env.MONGODB_URI,{autoIndex:false});
try{
 const prior=previous?JSON.parse(await readFile(previous,"utf8")):null;
 if(prior&&(!/^[a-f0-9]{64}$/.test(prior.signature||"")||!timingSafeEqual(Buffer.from(sign(prior),"hex"),Buffer.from(prior.signature,"hex"))||prior.tenantId!==String(tenantId)))throw Error("Previous checkpoint is invalid or belongs to another tenant");
 const checkpoint=await runTransaction(mongoose.connection,async session=>{
   const head=await AuditHead.findOne(scope).session(session).lean();
   const legacy=await AuditEvent.countDocuments({...scope,sequence:{$exists:false}}).session(session);
   const cursor=AuditEvent.find({...scope,sequence:{$exists:true}}).sort({sequence:1}).session(session).lean().cursor();
   let result;
   try{result=await inspectChain(cursor,head,signingKey(),legacy)}finally{await cursor.close()}
   if(!result.valid)throw Error("Audit chain invalid. Preserve the database for review.");
   if(prior){
     const earlier=prior.sequence?await AuditEvent.findOne({...scope,sequence:prior.sequence}).session(session).lean():{digest:genesis};
     if(!earlier||earlier.digest!==prior.digest||(head?.sequence||0)<prior.sequence)throw Error("History diverges from prior external checkpoint");
   }
   const data={tenantId:String(tenantId),sequence:head?.sequence||0,digest:head?.digest||genesis,createdAt:new Date().toISOString(),legacy};
   return {...data,signature:sign(data)};
 });
 const handle=await open(output,"wx",0o600);
 try{await handle.writeFile(JSON.stringify(checkpoint,null,2)+"\n")}finally{await handle.close()}
 console.log("Verified and wrote audit checkpoint. Preserve it separately from the database.");
}finally{await mongoose.disconnect()}
