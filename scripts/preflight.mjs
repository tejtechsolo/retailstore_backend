import "dotenv/config";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import { z } from "zod";
const env=process.env;
let connected=false;
class PreflightError extends Error {}
try{
 if(Number(process.versions.node.split(".")[0])<24)throw new PreflightError("Use Node 24 or newer");
 if(!env.MONGODB_URI || !mongoose.isObjectIdOrHexString(env.TENANT_ID) ||
   !(env.AUTH_SECRET?.length>=32)||!z.email().safeParse(env.SUPER_ADMIN_EMAIL).success)throw new PreflightError("Check database, tenant, auth key and owner configuration");
 const origin=new URL(env.WEB_ORIGIN);
 if(origin.origin!==env.WEB_ORIGIN || (env.NODE_ENV==="production"&&origin.protocol!=="https:"))throw new PreflightError("WEB_ORIGIN must be an exact HTTPS origin in production");
 if(env.AUDIT_SECRET && env.AUDIT_SECRET.length<32)throw new PreflightError("AUDIT_SECRET must be at least 32 characters");
 if(env.SHIPMENT_WEBHOOK_SECRET && env.SHIPMENT_WEBHOOK_SECRET.length<32)throw new PreflightError("SHIPMENT_WEBHOOK_SECRET must be at least 32 characters");
 const gateway=[env.RAZORPAY_KEY_ID,env.RAZORPAY_KEY_SECRET,env.RAZORPAY_WEBHOOK_SECRET].filter(Boolean);
 if(gateway.length!==0&&gateway.length!==3)throw new PreflightError("Incomplete gateway configuration");
 if(env.RAZORPAY_REFUNDS_ENABLED==="true"&&gateway.length!==3)throw new PreflightError("Online refunds require a configured gateway");
 if(Boolean(env.SMTP_URL)!==Boolean(env.SMTP_FROM))throw new PreflightError("Incomplete SMTP configuration");
 await mongoose.connect(env.MONGODB_URI,{serverSelectionTimeoutMS:6000,autoIndex:false});
 connected=true;
 const db=mongoose.connection.db;
 const hello=await db.admin().command({hello:1});
 if(!hello.setName && hello.msg!=="isdbgrid")throw new PreflightError("MongoDB must be a replica set or transaction-capable cluster");
 const tid=new mongoose.Types.ObjectId(env.TENANT_ID);
 const binding=await db.collection("deployments").findOne({_id:"store"});
 if(binding&&String(binding.tenantId)!==String(tid))throw new PreflightError("Database belongs to another tenant");
 if(!binding)for(const name of ["staffs","products","entries","auditevents","stockmovements"])
   if(await db.collection(name).findOne({tenantId:{$ne:tid}},{projection:{_id:1}}))throw new PreflightError("Database contains another tenant");
 const existing=await db.collection("staffs").findOne({tenantId:tid,email:env.SUPER_ADMIN_EMAIL.toLowerCase(),role:"super_admin",active:true},{projection:{_id:1}});
 if(!existing&&!(env.ADMIN_NAME&&env.INITIAL_PASSWORD?.length>=14))throw new PreflightError("First start needs owner name and initial password");
 const settings=await db.collection("entries").findOne({tenantId:tid,kind:"settings"},{projection:{"data.emailOtpEnabled":1}});
 if(settings?.data.emailOtpEnabled&&!env.SMTP_URL)throw new PreflightError("Staff email OTP is enabled but SMTP is missing");
 if(process.argv.includes("--smtp")){
   if(!env.SMTP_URL)throw new PreflightError("SMTP not configured");
   const transport=nodemailer.createTransport(env.SMTP_URL,{connectionTimeout:8000,greetingTimeout:8000});
   try{await transport.verify()}catch{throw new PreflightError("SMTP verification failed")}finally{transport.close?.()}
 }
 console.log("Preflight passed: configuration, transaction-capable database, and tenant binding.");
 console.log("Optional services:",JSON.stringify({smtp:!!env.SMTP_URL,gateway:gateway.length===3,refunds:env.RAZORPAY_REFUNDS_ENABLED==="true",shipment:!!env.SHIPMENT_WEBHOOK_SECRET}));
 if(!env.AUDIT_SECRET)console.log("Audit uses AUTH_SECRET fallback. Keep its value stable.");
}catch(err){
 // Never print a database URI, provider response, or credential-bearing stack.
 console.error("Preflight failed:",err instanceof PreflightError ? err.message : "Configuration or database connection failed");
 process.exitCode=1;
}finally{if(connected)await mongoose.disconnect()}
