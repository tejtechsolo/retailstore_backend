import { test } from "node:test";
import assert from "node:assert/strict";
import { credit, checkSignature } from "../src/services/razorpay.js";
import { disposition } from "../src/services/disposition.js";
test("held inventory cannot re-enter sale twice", () => {
  const p = { stock: 12, damaged: 4 };
  assert.deepEqual(disposition(p, "recover", 4), { stock: 16, damaged: 0 });
  assert.throws(() => disposition(p, "recover", 5));
  assert.deepEqual(disposition(p, "expire", -3), { stock: 9, expired: 3 });
  assert.throws(() => disposition(p, "damage", 2));
});
test("late capture creates a refund liability once", () => {
  const invoice = {
    gatewayOrder: "order_A",
    gatewayAmount: 900,
    total: 1000,
    paid: 100,
    status: "Cancelled",
  };
  const p = {
    order_id: "order_A",
    amount: 900,
    currency: "INR",
    captured: true,
    status: "captured",
    id: "pay_A",
  };
  for (const bad of [
    { amount: 901 },
    { currency: "USD" },
    { order_id: "order_B" },
    { captured: false },
  ])
    assert.throws(() => credit(invoice, { ...p, ...bad }));
  const paid = credit(invoice, p);
  assert.equal(paid.refund, 1000);
  assert.equal(credit(paid, p), paid);
  assert.throws(() => checkSignature("body", "a".repeat(64), "secret"));
});
