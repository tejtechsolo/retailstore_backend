import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ensure } from "../domain.js";
export const refundEnabled = () => process.env.RAZORPAY_REFUNDS_ENABLED === "true";
export const activeRefund = data => (data.gatewayRefunds || []).find(x => ["starting","pending"].includes(x.status));
const remoteId = z.string().regex(/^rfnd_[a-zA-Z0-9]+$/);
const paymentId = z.string().regex(/^pay_[a-zA-Z0-9]+$/);

export function applyGatewayRefund(data, remote) {
  const attempts = data.gatewayRefunds || [];
  const attempt = attempts.find(x => x.receipt === remote.receipt);
  ensure(attempt && data.paymentId === remote.payment_id && attempt.amount === remote.amount &&
    remote.currency === "INR" && ["pending","processed","failed"].includes(remote.status) &&
    remoteId.safeParse(remote.id).success && (!attempt.id || attempt.id === remote.id),
    "Refund does not match the requested invoice",409);
  // Provider events may arrive out of order. Never reverse a recorded completion.
  if (attempt.status === "processed" || (attempt.status === "failed" && remote.status === "pending")) return data;
  if (attempt.status === remote.status && attempt.id === remote.id) return data;
  const next = {...data, gatewayRefunds:attempts.map(x=>x.receipt===attempt.receipt
    ? {...x,id:remote.id,status:remote.status} : x)};
  if (remote.status === "processed") {
    ensure(data.refund >= attempt.amount,"Refund liability changed. Reconcile provider.",409);
    next.refund -= attempt.amount;
    next.refunded=(data.refunded||0)+attempt.amount;
    next.refunds=[...(data.refunds||[]),{reference:remote.id,amount:attempt.amount,date:new Date(),provider:"razorpay"}];
  }
  return next;
}

export function gatewayRefunds(app,{scope,Entry,tx,audit,gate,gateway,ready}) {
  async function settle(r,remote) {
    const receipt = z.uuid().parse(remote.receipt);
    return tx(async session=>{
      const order=await Entry.findOne({...scope,kind:"order","data.paymentId":paymentId.parse(remote.payment_id),"data.gatewayRefunds.receipt":receipt}).session(session);
      // Unrelated refunds from the merchant's provider dashboard are reconciled externally.
      if(!order)return {matched:false};
      const before=order.data, after=applyGatewayRefund(before,remote);
      if(after!==before){
        order.data=after;await order.save({session});
        await audit(r,"payment.refund."+remote.status,"order",order.id,before,after,session);
      }
      return {matched:true,status:remote.status,refund:after.refund,refunded:after.refunded};
    });
  }
  app.post("/api/pay/refund",async(r,res)=>{
    gate(r);ready();
    const {id,version}=z.object({id:z.string().regex(/^[a-f0-9]{24}$/),version:z.string()}).parse(r.body);
    const {payment,attempt}=await tx(async session=>{
      const order=await Entry.findOne({...scope,kind:"order",_id:id}).session(session);
      ensure(order?.data.paymentId,"Captured online payment required",409);
      const before=order.data;
      let attempt=activeRefund(before);
      if(!attempt){
        ensure(refundEnabled(),"Online refunds disabled",503);
        ensure(order.updatedAt.toISOString()===version,"Record changed. Refresh first.",409);
        ensure(!before.gatewayRefunds?.some(a=>a.status==="failed"),"Review failed refund in provider dashboard before recording an external refund.",409);
        // Constrain online refunds to money collected online. Manual receipts may need separate reconciliation.
        const amount=Math.min(before.refund||0,(before.gatewayAmount||0)-(before.refunded||0));
        ensure(Number.isSafeInteger(amount)&&amount>=100,"No eligible online refund of at least ₹1",409);
        attempt={receipt:randomUUID(),amount,status:"starting"};
        order.data={...before,gatewayRefunds:[...(before.gatewayRefunds||[]),attempt]};
        await order.save({session});await audit(r,"payment.refund.request","order",order.id,before,order.data,session);
      }
      return {payment:paymentId.parse(before.paymentId),attempt};
    });
    // Never issue a second refund after losing the response. Reuse the durable
    // operation's receipt and idempotency key, or fetch the known refund.
    ensure(attempt.id || refundEnabled(),"Online refund initiation disabled",503);
    const remote=attempt.id
      ? await gateway("payments/"+payment+"/refunds/"+remoteId.parse(attempt.id))
      : await gateway("payments/"+payment+"/refund",{amount:attempt.amount,speed:"normal",receipt:attempt.receipt},{"X-Refund-Idempotency":attempt.receipt});
    res.json(await settle(r,remote));
  });
  return settle;
}
