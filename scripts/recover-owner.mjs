import { runTransaction } from "../src/services/transactions.js";
import "dotenv/config";
import mongoose from "mongoose";
import { Staff } from "../src/models/staff.js";
import { owner, replaceCredentials } from "../src/auth.js";
import { recordAudit } from "../src/services/audit.js";
import { AuditHead } from "../src/models/audit-head.js";
import { AuditEvent } from "../src/models/audit-event.js";
import { randomUUID } from "node:crypto";
if (process.env.CONFIRM_OWNER_RECOVERY !== owner() ||
    !mongoose.isObjectIdOrHexString(process.env.TENANT_ID) ||
    !process.env.RECOVERY_PASSWORD || !process.env.MONGODB_URI ||
    !(process.env.AUTH_SECRET?.length >= 32)) throw Error("Check recovery confirmation and configuration");
await mongoose.connect(process.env.MONGODB_URI);
try{
  await Promise.all([Staff,AuditHead,AuditEvent].map(model=>model.init()));
  await runTransaction(mongoose.connection, async session=>{
    const actor = await Staff.findOne({ tenantId:process.env.TENANT_ID, email:owner(), role:"super_admin", active:true }).session(session);
    if (!actor) throw Error("Configured owner not found");
    const before=actor.toObject();
    await replaceCredentials(actor,process.env.RECOVERY_PASSWORD,session);
    await recordAudit({tenantId:actor.tenantId,actorId:actor.id,resourceType:"staff",
      action:"owner.credentials.recover",resourceId:actor.id,outcome:"success",
      requestId:randomUUID(),before,after:actor.toObject(),session});
  });
  console.log("Owner credentials reset. Previous sessions and authenticator codes are no longer valid.");
}finally{await mongoose.disconnect()}
