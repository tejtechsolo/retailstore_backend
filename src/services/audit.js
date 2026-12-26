import { runTransaction } from "./transactions.js";
import { isDeepStrictEqual } from "node:util";
import { AuditHead } from "../models/audit-head.js";
import { auditDigest, genesis, signingKey } from "./audit-integrity.js";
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
    "validUntil","status","convertedOrder",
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
    "payment", "payments", "refunds",
    "sourceQuotation","gatewayRefunds","gatewayAmount",
    "gatewayOrder",
    "paymentId",
    "refund",
    "refundReference",
    "refunded",
  ],
  customer: ["name", "address", "limit", "contact", "enforceCredit"],
  supplier: ["name", "code", "contact"],
  settings: ["company", "gstin", "address", "terms", "emailOtpEnabled", "logo"],
  purchase: ["supplier", "sku", "pieces", "cost", "status", "paid", "payments"],
  wishlist:["items"],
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
  staff: ["name", "role", "active", "credentialRevision"],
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
export async function recordAudit(params) {
  if (!params.session) {
    return runTransaction(AuditEvent.db, session => recordAudit({ ...params, session }));
  }
  const { tenantId, actorId, action, resourceType, resourceId, outcome,
    requestId, before, after, session } = params;
  const changes = auditChanges(resourceType, before, after);
  // The head update serializes audit writers within the tenant and rolls back
  // with the business mutation. Setup initializes it for each tenant.
  const head = await AuditHead.findOneAndUpdate(
    { tenantId }, { $inc: { sequence: 1 }, $setOnInsert: { digest: genesis } },
    { upsert: true, returnDocument: "after", session }
  );
  const event = new AuditEvent({ tenantId, actorId, action, resourceType,
    resourceId, outcome, requestId, changes, sequence: head.sequence,
    previousDigest: head.digest });
  event.digest = auditDigest(event.toObject(), signingKey());
  await event.validate();
  // Insert the validated, immutable record directly so the driver's transaction
  // retries do not reset strict embedded Mongoose documents (audit changes).
  await AuditEvent.collection.insertOne(event.toObject(), { session, ignoreUndefined:true });
  await AuditHead.updateOne({ _id: head._id, sequence: head.sequence },
    { $set: { digest: event.digest } }, { session });
  return event;
}
