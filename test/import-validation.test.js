import test from "node:test";
import assert from "node:assert/strict";
import { validateImport } from "../src/services/import-validation.js";
const row = {
  sku: "abc",
  name: "Snack",
  purchasePaise: 100,
  retailPaise: 150,
  wholesalePaise: 120,
  stock: 10,
};
test("reject duplicate normalized SKU", () =>
  assert.equal(
    validateImport([row, { ...row, sku: " ABC " }]).canImport,
    false,
  ));
test("reject existing SKU in create mode", () =>
  assert.equal(validateImport([row], ["ABC"]).canImport, false));
test("allow explicit update", () =>
  assert.equal(validateImport([row], ["ABC"], "update").canImport, true));
test("reject negative stock", () =>
  assert.equal(validateImport([{ ...row, stock: -1 }]).canImport, false));
