import { isDeepStrictEqual } from "node:util";
import { AuditEvent } from "../models/audit-event.js";
const fields = {
  brand: ["name"],
  category: ["name"],
  quotation: [
    "lines",
    "name",
    "contact",
    "address",
    "discount",
    "total",
    "validUntil",
    "number",
    "tax",
    "interstate",
  ],
  order: [
    "notes",
    "credited",
    "shipment",
    "lines",
    "total",
    "tax",
    "paid",
    "status",
    "number",
    "discount",
    "interstate",
    "payment",
    "gatewayAmount",
    "gatewayOrder",
    "paymentId",
    "refund",
    "refundReference",
    "refunded",
  ],
  customer: ["name", "address", "limit", "contact"],
  supplier: ["name", "code", "contact"],
  settings: ["company", "gstin", "address", "terms", "emailOtpEnabled", "logo"],
  purchase: ["supplier", "sku", "pieces", "cost", "status", "paid", "payments"],
  auth: [],
  import: [],
  product: [
    "sku",
    "name",
    "category",
    "brand",
    "purchasePaise",
    "retailPaise",
    "wholesalePaise",
    "stock",
    "lots",
    "pricing",
    "damaged",
    "expired",
    "piecesPerCase",
    "casePaise",
    "bulkCases",
    "minimum",
    "hsn",
    "gst",
    "expiry",
    "image",
    "low",
    "archived",
  ],
  staff: ["name", "role", "active"],
  stock: ["productId", "delta", "reason", "reference"],
  security: ["emailOtpEnabled"],
};
export function auditChanges(resourceType, before, after) {
  const allowed = fields[resourceType];
  if (!allowed) throw new Error("Audit field policy missing");
  return allowed.flatMap((field) => {
    const a = before?.[field] ?? null,
      b = after?.[field] ?? null;
    return isDeepStrictEqual(a, b) ? [] : [{ field, before: a, after: b }];
  });
}
export async function recordAudit({
  tenantId,
  actorId,
  action,
  resourceType,
  resourceId,
  outcome,
  requestId,
  before,
  after,
  session,
}) {
  const changes = auditChanges(resourceType, before, after);
  const [event] = await AuditEvent.create(
    [
      {
        tenantId,
        actorId,
        action,
        resourceType,
        resourceId,
        outcome,
        requestId,
        changes,
      },
    ],
    { session },
  );
  return event;
}
