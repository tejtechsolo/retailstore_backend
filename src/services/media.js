import sharp from "sharp";
import { createHash } from "node:crypto";
import { z } from "zod";
import { Product } from "../models/product.js";
import { ensure } from "../domain.js";
export function media(app, { scope, Entry, tx, audit, gate }) {
  app.get("/api/images/:key", async (r, res) => {
    const key = z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(r.params.key);
    const item = await Entry.findOne({ ...scope, kind: "media", key });
    ensure(item, "Image unavailable", 404);
    res.type("image/webp").send(Buffer.from(item.data.body, "base64"));
  });
  app.post("/api/images", async (r, res) => {
    gate(r);
    const { sku, version, body } = z
      .object({
        sku: z.string().max(80),
        version: z.string(),
        body: z.base64().max(960000),
      })
      .parse(r.body);
    let output;
    try {
      const img = sharp(Buffer.from(body, "base64"), {
        limitInputPixels: 16000000,
        failOn: "error",
      });
      const meta = await img.metadata();
      ensure(
        ["webp", "jpeg", "png"].includes(meta.format) &&
          (meta.pages || 1) === 1,
      );
      output = await img
        .rotate()
        .resize(1000, 1000, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      ensure(false, "Invalid or oversized raster image");
    }
    const key = createHash("sha256").update(output).digest("hex"),
      image = "/api/images/" + key;
    await tx(async (session) => {
      const p = await Product.findOne({
        ...scope,
        sku,
        archived: false,
      }).session(session);
      ensure(
        p && p.updatedAt.toISOString() === version,
        "SKU missing or changed. Refresh first.",
        409,
      );
      const before = p.image;
      await Entry.updateOne(
        { ...scope, kind: "media", key },
        { $setOnInsert: { data: { body: output.toString("base64") } } },
        { upsert: true, session },
      );
      p.image = image;
      await p.save({ session });
      await audit(
        r,
        "product.image",
        "product",
        p.id,
        { image: before },
        { image },
        session,
      );
    });
    res.json({ image });
  });
}
