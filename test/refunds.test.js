import { test } from "node:test";
import assert from "node:assert/strict";
import { applyGatewayRefund, activeRefund } from "../src/services/refunds.js";
test("refunds remain liabilities until verified processed and are never applied twice",()=>{
 const order={paymentId:"pay_test",refund:1000,paid:2000,gatewayRefunds:[{receipt:"a",amount:1000,status:"starting"}]};
 const remote={receipt:"a",amount:1000,payment_id:"pay_test",currency:"INR",id:"rfnd_test",status:"pending"};
 const pending=applyGatewayRefund(order,remote);
 assert.equal(pending.refund,1000);
 assert.ok(activeRefund(pending));
 assert.throws(()=>applyGatewayRefund(order,{...remote,amount:2000}));
 const completed=applyGatewayRefund(pending,{...remote,status:"processed"});
 assert.equal(completed.refund,0);
 assert.equal(completed.refunded,1000);
 assert.equal(activeRefund(completed),undefined);
 assert.equal(applyGatewayRefund(completed,remote),completed);
 assert.equal(applyGatewayRefund(completed,{...remote,status:"processed"}),completed);
});
