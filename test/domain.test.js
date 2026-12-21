import test from "node:test";
import assert from "node:assert/strict";
import { quote, bill, preview } from "../src/domain.js";
import { auditChanges } from "../src/services/audit.js";
const p = {
  name: "Crisps",
  category: "Snacks",
  sku: "abc",
  purchasePaise: 500,
  retailPaise: 1000,
  casePaise: 22000,
  wholesalePaise: 20000,
  piecesPerCase: 24,
  minimum: 1,
  bulkCases: 5,
  gst: 5,
  stock: 130,
};
test("reject duplicates, unknown update and malformed stock", () => {
  assert.equal(
    preview([p, { ...p, sku: " ABC " }], new Map(), "create").errors.length,
    1,
  );
  assert.equal(preview([p], new Map(), "update").errors.length, 1);
  assert.equal(
    preview([{ ...p, stock: -2 }], new Map(), "create").errors.length,
    1,
  );
});
test("mixed units and wholesale threshold", () => {
  const l = quote(p, { pieces: 7, cases: 5 });
  assert.equal(l.units, 127);
  assert.equal(l.amount, 107000);
  assert.equal(quote(p, { pieces: 10, cases: 1 }).amount, 32000);
  assert.equal(bill([l], 7000).total, 105000);
});
test("stock, expiry and minimum", () => {
  for (const product of [
    { ...p, expiry: "2000-01-01" },
    { ...p, minimum: 10 },
    { ...p, stock: 2 },
  ])
    assert.throws(() => quote(product, { pieces: 7, cases: 0 }));
});
test("capture price changes but never passwords", () => {
  assert.deepEqual(
    auditChanges("product", p, { ...p, casePaise: 23000, password: "hidden" }),
    [{ field: "casePaise", before: 22000, after: 23000 }],
  );
});
