import assert from "node:assert/strict";
import { test } from "node:test";
import { pick, restore, loose, available } from "../src/services/lots.js";
test("pick earliest unexpired first, then loose, and reverse in parts", () => {
  const p = {
    stock: 17,
    lots: ["2030", "2020", "2029"].map((year) => ({
      warehouse: "A",
      batch: year,
      expiry: year + "-01-01",
      units: 5,
    })),
  };
  assert.equal(loose(p), 2);
  assert.equal(available(p, "2028-01-01"), 12);
  assert.throws(() => pick(p, 13, "2028-01-01"));
  const picks = pick(p, 11, "2028-01-01");
  assert.deepEqual(
    picks.map((l) => l.batch),
    ["2029", "2030"],
  );
  p.stock -= 11;
  assert.equal(loose(p), 1);
  restore(p, picks, 0, 4);
  restore(p, picks, 4, 7);
  p.stock += 11;
  assert.equal(loose(p), 2);
  assert.equal(p.lots.length, 3);
});
