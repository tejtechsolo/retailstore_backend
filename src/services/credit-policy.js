import { createHash } from "node:crypto";
import { ensure } from "../domain.js";
export const contactKey = contact => createHash("sha256")
  .update(contact.trim().toLowerCase()).digest("hex");
export const due = order => Math.max(0, order.total - (order.credited || 0) - order.paid);

// Only enforce on staff dispatch. Unpaid checkout stays available for payment
// or cancellation. Older orders can still be matched by normalized contact.
export async function enforceDispatch({ Entry, scope, order, id, session }) {
  const contact = order.contact.trim().toLowerCase();
  const profile = await Entry.findOne({ ...scope, kind: "customer", key: contactKey(contact) }).session(session);
  if (!profile?.data.enforceCredit || !due(order)) return;
  // Write to the same profile before measuring exposure so simultaneous
  // dispatches of different orders cannot both pass using the same limit.
  await Entry.updateOne({ ...scope, _id: profile._id },
    { $inc: { "data.creditRevision": 1 } }, { session });
  const escaped = contact.replace(/[.*+?^${\}()|[\]\\]/g, "\\$&");
  const rows = await Entry.find({ ...scope, kind: "order", _id: { $ne: id },
    "data.status": { $in: ["Shipped", "Delivered"] },
    "data.contact": { $regex: "^" + escaped + "$", $options: "i" },
  }).session(session).select("data.total data.credited data.paid").lean();
  const exposure = rows.reduce((sum, r) => sum + due(r.data), due(order));
  ensure(exposure <= profile.data.limit, "Customer credit limit exceeded. Record payment before shipping.", 409);
}
