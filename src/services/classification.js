import { z } from "zod";
import { Product } from "../models/product.js";
import { ensure } from "../domain.js";

const label = z.string().trim().min(1).max(100);
const schema = z.object({
  kind: z.enum(["category", "brand"]),
  name: label.optional(),
  previous: label.optional(),
});
const normalize = (name) => name.normalize("NFKC").toLowerCase();
export function classifications(app, { Entry, scope, tx, audit, gate }) {
  async function list(products, session = null) {
    const result = { category: new Set(), brand: new Set() };
    for (const p of products)
      for (const k of Object.keys(result)) if (p[k]) result[k].add(p[k]);
    for (const record of await Entry.find({
      ...scope,
      kind: { $in: ["category", "brand"] },
    }).session(session))
      result[record.kind].add(record.data.name);
    return Object.fromEntries(
      Object.entries(result).map(([k, v]) => [k, Array.from(v).sort()]),
    );
  }
  app.post("/api/classification", async (r, res) => {
    gate(r);
    const { kind, name, previous } = schema.parse(r.body);
    ensure(name !== previous, "Choose a different name");
    await tx(async (session) => {
      const products = await Product.find(scope).session(session);
      const labels = (await list(products, session))[kind];
      if (previous)
        ensure(labels.includes(previous), "Name changed. Refresh first.", 409);
      if (name)
        ensure(
          !labels.some(
            (l) => l !== previous && normalize(l) === normalize(name),
          ),
          "Name already exists",
          409,
        );
      const linked = previous
        ? products.filter((p) => p[kind] === previous)
        : [];
      ensure(name || !linked.length, "Reassign linked products first", 409);
      if (previous)
        await Entry.deleteOne(
          { ...scope, kind, key: normalize(previous), "data.name": previous },
          { session },
        );
      if (name)
        await Entry.create(
          [{ ...scope, kind, key: normalize(name), data: { name } }],
          { session },
        );
      for (const p of linked) {
        p[kind] = name;
        await p.save({ session });
        await audit(
          r,
          "product.reclassify",
          "product",
          p.id,
          { [kind]: previous },
          { [kind]: name },
          session,
        );
      }
      await audit(
        r,
        kind + (previous ? (name ? ".rename" : ".delete") : ".create"),
        kind,
        previous || name,
        previous ? { name: previous } : null,
        name ? { name } : null,
        session,
      );
    });
    res.json({ ok: true });
  });
  return list;
}
