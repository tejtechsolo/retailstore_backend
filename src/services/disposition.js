import { ensure } from "../domain.js";
export function disposition(product, kind, delta) {
  ensure(
    Number.isSafeInteger(delta) && delta !== 0,
    "Enter a nonzero quantity",
  );
  const field = { damage: "damaged", recover: "damaged", expire: "expired" }[
    kind
  ];
  ensure(
    ["damage", "recover", "expire", "adjust"].includes(kind),
    "Unknown adjustment",
  );
  ensure(
    kind === "adjust" || (kind === "recover" ? delta > 0 : delta < 0),
    "Invalid stock direction",
  );
  const stock = product.stock + delta;
  ensure(
    stock >= 0 && stock <= 100000000,
    "Insufficient or excessive stock",
    409,
  );
  if (!field) return { stock };
  const held = (product[field] || 0) - delta;
  ensure(held >= 0 && held <= 100000000, "Check held quantity", 409);
  return { stock, [field]: held };
}
