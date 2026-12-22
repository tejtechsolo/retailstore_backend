import { z } from "zod";
import { Product } from "../models/product.js";
import { ensure } from "../domain.js";
export function rates(p, today = new Date().toISOString().slice(0, 10)) {
  const rule = p.pricing || {};
  const percent = rule.start <= today && today <= rule.end ? rule.percent : 0;
  const price = (value) =>
    Math.max(1, Math.round((value * (100 - percent)) / 100));
  const { pricing, ...rest } = p;
  return {
    ...rest,
    retailPaise: price(p.retailPaise),
    casePaise: price(p.casePaise),
    wholesalePaise: price(p.wholesalePaise),
    percent,
    tiers: (rule.tiers || []).map((t) => ({
      minimum: t.minimum,
      price: price(t.price),
    })),
  };
}
export function prices(app, { scope, tx, audit, gate }) {
  app.post("/api/pricing", async (r, res) => {
    gate(r);
    const { id, version, ...pricing } = z
      .object({
        id: z.string().regex(/^[a-f0-9]{24}$/),
        version: z.string(),
        tiers: z
          .array(
            z.object({
              minimum: z.number().int().min(2).max(9999),
              price: z.number().int().positive(),
            }),
          )
          .max(10),
        percent: z.number().int().min(0).max(95),
        start: z.iso.date().optional(),
        end: z.iso.date().optional(),
      })
      .parse(r.body);
    ensure(
      !pricing.percent ||
        (pricing.start && pricing.end && pricing.start <= pricing.end),
      "Check promotion dates",
    );
    await tx(async (session) => {
      const p = await Product.findOne({
        ...scope,
        _id: id,
        archived: false,
      }).session(session);
      ensure(
        p && p.updatedAt.toISOString() === version,
        "Product changed. Refresh first.",
        409,
      );
      validateTiers(pricing.tiers, p.retailPaise);
      const before = p.toObject();
      p.pricing = pricing;
      await p.save({ session });
      await audit(
        r,
        "product.pricing",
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
export function validateTiers(tiers = [], retail) {
  let last = 1,
    rate = retail;
  for (const tier of tiers) {
    ensure(
      tier.minimum > last && tier.price < rate,
      "Increase each threshold and decrease each unit price below retail",
    );
    last = tier.minimum;
    rate = tier.price;
  }
}
