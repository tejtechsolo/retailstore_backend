import { createHmac } from "node:crypto";

// Stable across BSON round trips and different object key orders.
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
};
export function auditDigest(event, secret) {
  if (!secret) throw Error("Audit signing key missing");
  const { _id, tenantId, actorId, action, resourceType, resourceId,
    outcome, requestId, changes, occurredAt, sequence, previousDigest } = event;
  const payload = JSON.parse(JSON.stringify({
    _id, tenantId, actorId, action, resourceType, resourceId, outcome,
    requestId, changes, occurredAt, sequence, previousDigest,
  }));
  return createHmac("sha256", secret)
    .update("stock-snack/audit/v1\n")
    .update(JSON.stringify(canonical(payload))).digest("hex");
}
export const signingKey = () => process.env.AUDIT_SECRET || process.env.AUTH_SECRET;
export const genesis = "0".repeat(64);

export async function inspectChain(events, head, secret, legacy = 0) {
  let sequence = 0, digest = genesis;
  for await (const event of events) {
    if (event.sequence !== sequence + 1 ||
        event.previousDigest !== digest ||
        event.digest !== auditDigest(event, secret))
      return { valid: false, checked: sequence, firstInvalid: sequence + 1, legacy };
    sequence = event.sequence;
    digest = event.digest;
  }
  return {
    valid: sequence === (head?.sequence || 0) && digest === (head?.digest || genesis),
    checked: sequence,
    legacy,
    ...((sequence !== (head?.sequence || 0) || digest !== (head?.digest || genesis))
      ? { firstInvalid: sequence + 1 } : {}),
  };
}
