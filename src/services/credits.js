import { z } from "zod";
import { ensure, text } from "../domain.js";
export function creditNote(order, request) {
  ensure(order.status === "Delivered", "Only delivered orders can be returned");
  const full = request.status === "Returned";
  ensure(
    full || !order.gatewayOrder || order.paymentId,
    "Resolve pending online payment before partial return",
    409,
  );
  const reason = full ? "Full return" : text.parse(request.reason);
  const lines = order.lines.map((l) => ({ ...l })),
    items = [];
  let total = 0,
    tax = 0;
  for (const l of lines) {
    if (!full && l.sku !== request.sku) continue;
    const offset = l.returned || 0;
    const units = full
      ? l.units - offset
      : z.number().int().positive().parse(request.returnUnits);
    if (!units) continue;
    ensure(units + offset <= l.units, "Return exceeds remaining units", 409);
    // Cumulative allocation keeps paise exact across multiple returns.
    const portion = (amount) =>
      Number(
        (BigInt(amount) * BigInt(offset + units)) / BigInt(l.units) -
          (BigInt(amount) * BigInt(offset)) / BigInt(l.units),
      );
    const taxable = portion(l.amount - l.discount),
      gst = portion(l.tax);
    total += taxable + gst;
    tax += gst;
    items.push({ sku: l.sku, units, taxable, gst, offset });
    l.returned = offset + units;
  }
  ensure(items.length, "No returnable units");
  const previous = order.notes || [],
    note = {
      number: order.number + "-CN-" + (previous.length + 1),
      date: new Date(),
      items,
      total,
      tax,
      reason,
    };
  const credited = (order.credited || 0) + total;
  const refund = Math.max(
    0,
    order.paid - (order.refunded || 0) - (order.total - credited),
  );
  return {
    lines,
    notes: [...previous, note],
    credited,
    refund,
    status: lines.every((l) => l.returned === l.units)
      ? "Returned"
      : "Delivered",
  };
}
