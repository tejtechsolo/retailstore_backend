import mongoose from "mongoose";
const schema = new mongoose.Schema({
  _id: String,
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
}, { versionKey: false });
export const Deployment = mongoose.model("Deployment", schema);
