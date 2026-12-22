import { creditNote } from "../src/services/credits.js";
import { test } from "node:test";
import assert from "node:assert/strict";
test("partial notes and closing note reconcile exact GST, paise and previous refund", () => {
  const o = {
    number: "A",
    paid: 107,
    total: 107,
    status: "Delivered",
    lines: [{ sku: "SKU", units: 3, amount: 102, discount: 1, tax: 6 }],
  };
  const request = { returnUnits: 1, sku: "SKU", reason: "Returned" };
  Object.assign(o, creditNote(o, request));
  assert.equal(o.refund, 35);
  o.refunded = 35;
  assert.throws(() => creditNote(o, { ...request, returnUnits: 3 }));
  Object.assign(o, creditNote(o, { status: "Returned" }));
  assert.equal(o.credited, 107);
  assert.equal(o.refund, 72);
  assert.equal(o.status, "Returned");
  assert.equal(o.notes[1].items[0].offset, 1);
  assert.throws(() => creditNote(o, request));
});
