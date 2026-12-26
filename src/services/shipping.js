import { createHash } from "node:crypto";
import { z } from "zod";
import { ensure, text } from "../domain.js";
import { checkSignature } from "./razorpay.js";

// Provider-neutral authenticated adapter. Booking happens with the merchant's
// chosen courier; only tracking events for previously recorded shipments apply.
export function shipping(app,{scope,Entry,tx,audit}){
  app.post("/api/shipping/webhook",async(r,res)=>{
    const secret=process.env.SHIPMENT_WEBHOOK_SECRET;
    ensure(secret?.length>=32,"Shipment integration unavailable",503);
    checkSignature(r.rawBody,r.get("x-shipment-signature"),secret);
    const event=z.object({eventId:text,carrier:text,tracking:text,status:z.enum(["In transit","Out for delivery","Delivered","Exception"]),occurredAt:z.iso.datetime()}).parse(r.body);
    const key=createHash("sha256").update(event.eventId).digest("hex");
    const result=await tx(async session=>{
      const seen=await Entry.findOne({...scope,kind:"shipment_event",key}).session(session);
      if(seen){
        ensure(seen.data.carrier===event.carrier&&seen.data.tracking===event.tracking&&seen.data.status===event.status&&seen.data.occurredAt===event.occurredAt,"Shipment event identity already used",409);
        return {duplicate:true};
      }
      const matches=await Entry.find({...scope,kind:"order","data.shipment.carrier":event.carrier,"data.shipment.tracking":event.tracking}).limit(2).session(session);
      ensure(matches.length===1,"Unknown or ambiguous shipment",409);
      const order=matches[0],before=order.data;
      const last=before.shipment.lastEventAt;
      const happened=Date.parse(event.occurredAt);
      ensure(happened<=Date.now()+300000,"Shipment event is in the future");
      await Entry.create([{...scope,kind:"shipment_event",key,data:event}],{session});
      if(before.status==="Shipped"&&(!last||Date.parse(last)<=happened)){
        order.data={...before,status:event.status==="Delivered"?"Delivered":before.status,
          shipment:{...before.shipment,deliveryStatus:event.status,lastEventAt:event.occurredAt}};
        await order.save({session});
        await audit(r,"shipment.event","order",order.id,before,order.data,session);
        return {applied:true};
      }
      await audit(r,"shipment.ignored","order",order.id,null,null,session);
      return {applied:false};
    });
    res.json(result);
  });
}
