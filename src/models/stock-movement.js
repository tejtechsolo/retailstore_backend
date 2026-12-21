import mongoose from "mongoose";
const schema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      required: false,
      immutable: true,
    },
    delta: {
      type: Number,
      required: true,
      validate: (v) => Number.isSafeInteger(v) && v !== 0,
    },
    reason: { type: String, required: true, trim: true, maxlength: 250 },
    reference: { type: String, required: true, maxlength: 100 },
  },
  { timestamps: true, strict: "throw" },
);
schema.index({ tenantId: 1, reference: 1 }, { unique: true });
export const StockMovement = mongoose.model("StockMovement", schema);
