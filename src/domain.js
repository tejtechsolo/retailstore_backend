import { z } from "zod";
export function ensure(test, message = "Invalid request", status = 400) {
  if (!test) throw Object.assign(new Error(message), { status });
}
const int = z.number().int().min(0).max(100000000),
  positive = int.min(1);
export const text = z.string().trim().min(1).max(150);
export const image = z.union([
  z.string().regex(/^\/api\/images\/[a-f0-9]{64}$/),
  z.literal(""),
  z.string().url().startsWith("https://").max(500),
]);
export const product = z
  .strictObject({
    sku: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9._-]{0,79}$/),
    name: text,
    category: text,
    brand: z.string().trim().max(100).default(""),
    purchasePaise: int,
    retailPaise: positive,
    wholesalePaise: positive,
    casePaise: positive,
    piecesPerCase: positive.max(10000),
    bulkCases: positive,
    minimum: positive.default(1),
    stock: int,
    low: int.default(10),
    gst: int.max(100).default(0),
    hsn: z
      .string()
      .regex(/^([0-9]{4,8})?$/)
      .default(""),
    expiry: z.union([z.literal(""), z.iso.date()]).default(""),
    image: image.default(""),
  })
  .refine(
    (p) => p.wholesalePaise <= p.casePaise,
    "Bulk case price exceeds regular case price",
  );
export function preview(rows, existing, mode) {
  ensure(
    ["create", "update"].includes(mode) &&
      Array.isArray(rows) &&
      rows.length > 0 &&
      rows.length <= 500,
    "Choose 1–500 rows and a valid mode",
  );
  const seen = new Set(),
    valid = [],
    errors = [];
  rows.forEach((raw, i) => {
    const result = product.safeParse(raw);
    if (!result.success) {
      errors.push({
        row: i + 2,
        error: result.error.issues
          .map((x) => x.path.join(".") + " " + x.message)
          .join(", "),
      });
      return;
    }
    const p = result.data,
      old = existing.get(p.sku);
    const error = seen.has(p.sku)
      ? "Duplicate SKU in upload"
      : old?.archived
        ? "Archived SKU"
        : mode === "create" && old
          ? "SKU already exists"
          : mode === "update" && !old
            ? "Unknown SKU"
            : "";
    seen.add(p.sku);
    if (error) errors.push({ row: i + 2, error });
    else valid.push(p);
  });
  return { valid, errors };
}
export function quote(p, line, now = new Date()) {
  const { cases, pieces } = z
    .object({ cases: int.max(9999), pieces: int.max(9999) })
    .parse(line);
  const units = cases * p.piecesPerCase + pieces;
  ensure(
    units >= p.minimum && units <= p.stock,
    "Check minimum order and stock for " + p.sku,
  );
  ensure(
    !p.expiry || p.expiry >= now.toISOString().slice(0, 10),
    "Expired product",
  );
  const rate = cases >= p.bulkCases ? p.wholesalePaise : p.casePaise;
  const pieceRate = (p.tiers || []).reduce(
    (price, t) => (pieces >= t.minimum ? t.price : price),
    p.retailPaise,
  );
  const amount = rate * cases + pieces * pieceRate;
  ensure(amount <= 1e10, "Order too large");
  return {
    sku: p.sku,
    name: p.name,
    hsn: p.hsn,
    gst: p.gst,
    cases,
    pieces,
    units,
    rate,
    pieceRate,
    amount,
    cost: p.purchasePaise * units,
  };
}
export function bill(lines, discount = 0) {
  int.parse(discount);
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  ensure(discount <= subtotal && subtotal <= 1e10, "Invalid discount or total");
  let applied = 0,
    cumulative = 0,
    tax = 0;
  for (const l of lines) {
    cumulative += l.amount;
    const target = Number(
      (BigInt(cumulative) * BigInt(discount)) / BigInt(subtotal),
    );
    l.discount = target - applied;
    applied = target;
    l.tax = Math.round(((l.amount - l.discount) * l.gst) / 100);
    tax += l.tax;
  }
  return { lines, subtotal, discount, tax, total: subtotal - discount + tax };
}
