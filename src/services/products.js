import { runTransaction } from "./transactions.js";
import mongoose from "mongoose";
import { Product } from "../models/product.js";
import { recordAudit } from "./audit.js";
const fields = [
  "sku",
  "name",
  "category",
  "brand",
  "purchasePaise",
  "retailPaise",
  "wholesalePaise",
  "piecesPerCase",
];
function input(data) {
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).some((k) => !fields.includes(k))
  )
    throw new Error("Invalid product fields");
  return Object.fromEntries(Object.entries(data));
}
function authorize(actor) {
  if (
    !actor?.active ||
    !actor.tenantId ||
    !actor._id ||
    !["super_admin", "tenant_admin"].includes(actor.role)
  )
    throw new Error("Forbidden");
}
export async function listProducts(actor) {
  authorize(actor);
  return Product.find({ tenantId: actor.tenantId, archived: false })
    .sort({ _id: 1 })
    .limit(100)
    .lean();
}
export async function saveProduct(actor, data, id) {
  authorize(actor);
  const values = input(data);
  return runTransaction(mongoose.connection, async (session) => {
    const before = id
      ? await Product.findOne({
          _id: id,
          tenantId: actor.tenantId,
          archived: false,
        }).session(session)
      : null;
    if (id && !before) throw new Error("Product not found");
    const previous = before?.toObject();
    const product = before || new Product({ tenantId: actor.tenantId });
    product.set(values);
    await product.save({ session });
    await recordAudit({
      tenantId: actor.tenantId,
      actorId: actor._id,
      action: id ? "product.update" : "product.create",
      resourceType: "product",
      resourceId: String(product._id),
      outcome: "success",
      before: previous,
      after: product.toObject(),
      session,
    });
    return product;
  });
}
export async function archiveProduct(actor, id) {
  authorize(actor);
  return runTransaction(mongoose.connection, async (session) => {
    const product = await Product.findOne({
      _id: id,
      tenantId: actor.tenantId,
      archived: false,
    }).session(session);
    if (!product || product.stock || product.damaged)
      throw Object.assign(
        new Error("Clear available and damaged stock first"),
        { status: 409 },
      );
    const before = product.toObject();
    product.archived = true;
    await product.save({ session });
    await recordAudit({
      tenantId: actor.tenantId,
      actorId: actor._id,
      action: "product.archive",
      resourceType: "product",
      resourceId: String(product._id),
      outcome: "success",
      before,
      after: product.toObject(),
      session,
    });
    return product;
  });
}
