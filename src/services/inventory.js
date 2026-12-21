import { recordAudit } from "./audit.js";
import mongoose from "mongoose";
import { Product } from "../models/product.js";
import { StockMovement } from "../models/stock-movement.js";
export async function adjustStock({
  tenantId,
  actorId,
  productId,
  delta,
  reason,
  reference,
}) {
  if (
    !Number.isSafeInteger(delta) ||
    delta === 0 ||
    typeof reason !== "string" ||
    !reason.trim() ||
    typeof reference !== "string" ||
    !reference.trim()
  )
    throw new Error("Invalid adjustment");
  return mongoose.connection.transaction(async (session) => {
    const product = await Product.findOneAndUpdate(
      {
        _id: productId,
        tenantId,
        archived: false,
        stock: {
          $gte: Math.max(0, -delta),
          $lte: 100000000 - Math.max(0, delta),
        },
      },
      { $inc: { stock: delta } },
      { new: true, session },
    );
    if (!product)
      throw Object.assign(
        new Error("Product unavailable or insufficient stock"),
        { status: 409 },
      );
    await StockMovement.create(
      [{ tenantId, actorId, productId, delta, reason, reference }],
      { session },
    );
    await recordAudit({
      tenantId,
      actorId,
      action: "stock.adjust",
      resourceType: "product",
      resourceId: String(product._id),
      outcome: "success",
      before: { stock: product.stock - delta },
      after: { stock: product.stock },
      session,
    });
    return product;
  });
}
