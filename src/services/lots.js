import { z } from "zod";
import { ensure } from "../domain.js";
import { Product } from "../models/product.js";
import { StockMovement } from "../models/stock-movement.js";
export const today = () => new Date().toISOString().slice(0, 10);
export const loose = (p) =>
  p.stock - (p.lots || []).reduce((n, l) => n + l.units, 0);
export function available(p, date = today()) {
  return (
    p.stock -
    (p.lots || []).reduce(
      (n, l) => n + (l.expiry && l.expiry < date ? l.units : 0),
      0,
    )
  );
}
export function pick(p, units, date = today()) {
  ensure(available(p, date) >= units, "Not enough unexpired stock", 409);
  const result = [];
  for (const lot of [...(p.lots || [])]
    .filter((x) => !x.expiry || x.expiry >= date)
    .sort((a, b) => (a.expiry || "9999").localeCompare(b.expiry || "9999"))) {
    if (!units) break;
    const count = Math.min(units, lot.units);
    result.push({
      warehouse: lot.warehouse,
      batch: lot.batch,
      expiry: lot.expiry,
      units: count,
    });
    lot.units -= count;
    units -= count;
  }
  p.lots = p.lots.filter((x) => x.units);
  return result;
}
export function restore(p, picks = [], start = 0, count = Infinity) {
  for (const x of picks) {
    const skip = Math.min(start, x.units);
    start -= skip;
    const units = Math.min(count, x.units - skip);
    if (!units) continue;
    const lot = p.lots.find(
      (l) =>
        l.warehouse === x.warehouse &&
        l.batch === x.batch &&
        l.expiry === x.expiry,
    );
    if (lot) lot.units += units;
    else p.lots.push({ ...x, units });
    count -= units;
  }
}
const code = z.string().trim().min(1).max(40).toUpperCase();
export function warehouses(app, { scope, tx, audit }) {
  app.post("/api/lots", async (r, res) => {
    const b = z
      .object({
        id: z.string().regex(/^[a-f0-9]{24}$/),
        version: z.string(),
        source: z.number().int().min(-1),
        warehouse: code.optional(),
        batch: code.optional(),
        expiry: z.union([z.iso.date(), z.literal("")]).default(""),
        units: z.number().int().positive().max(1e8),
        action: z.enum(["transfer", "expire", "damage"]),
        reference: z.uuid(),
      })
      .parse(r.body);
    await tx(async (session) => {
      const p = await Product.findOne({
        ...scope,
        _id: b.id,
        archived: false,
      }).session(session);
      ensure(
        p && p.updatedAt.toISOString() === b.version,
        "Inventory changed. Refresh before moving stock.",
        409,
      );
      const before = p.toObject(),
        from = p.lots[b.source];
      ensure(
        (b.source === -1 ? loose(p) : from?.units) >= b.units,
        "Check source quantity",
        409,
      );
      const origin = from ? from.warehouse + " / " + from.batch : "Unassigned";
      if (from) from.units -= b.units;
      let reason = b.action + " · " + origin;
      if (b.action === "transfer") {
        const warehouse = code.parse(b.warehouse),
          batch = from?.batch || code.parse(b.batch),
          expiry = from?.expiry ?? b.expiry;
        ensure(warehouse !== from?.warehouse, "Choose another warehouse");
        restore(p, [{ warehouse, batch, expiry, units: b.units }]);
        reason += " → " + warehouse + " / " + batch;
      } else {
        ensure(from, "Choose a batch");
        p.stock -= b.units;
        p[b.action === "expire" ? "expired" : "damaged"] += b.units;
      }
      p.lots = p.lots.filter((l) => l.units);
      ensure(p.lots.length <= 500, "Too many active batches");
      await p.save({ session });
      await StockMovement.create(
        [
          {
            ...scope,
            actorId: r.actor.id,
            productId: p.id,
            reference: b.reference,
            reason: reason + " · " + b.units + " pcs",
            delta: p.stock - before.stock,
            transfer: b.action === "transfer",
          },
        ],
        { session },
      );
      await audit(
        r,
        "lot." + b.action,
        "product",
        p.id,
        before,
        p.toObject(),
        session,
      );
    });
    res.json({ ok: true });
  });
}
