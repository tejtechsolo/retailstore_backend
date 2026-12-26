import { runTransaction } from "./transactions.js";
import { loose } from "./lots.js";
import { ensure } from "../domain.js";
import { disposition } from "./disposition.js";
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
  kind = "adjust",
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
  return runTransaction(mongoose.connection, async (session) => {
    const product = await Product.findOne({
      _id: productId,
      tenantId,
      archived: false,
    }).session(session);
    if (!product)
      throw Object.assign(new Error("Product unavailable"), { status: 409 });
    const before = product.toObject();
    ensure(
      loose(product) + delta >= 0,
      "Use Warehouses to remove allocated stock",
      409,
    );
    product.set(disposition(product, kind, delta));
    await product.save({ session });
    await StockMovement.create(
      [
        {
          tenantId,
          actorId,
          productId,
          delta,
          reason: kind + " · " + reason,
          reference,
        },
      ],
      { session },
    );
    await recordAudit({
      tenantId,
      actorId,
      action: "stock." + kind,
      requestId: reference,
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
