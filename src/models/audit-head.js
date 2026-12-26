import mongoose from "mongoose";
const schema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
  sequence: { type: Number, required: true },
  digest: { type: String, required: true },
}, { versionKey: false });
export const AuditHead = mongoose.model("AuditHead", schema);
