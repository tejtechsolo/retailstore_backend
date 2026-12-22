import mongoose from "mongoose";
const money = {
  type: Number,
  required: true,
  min: 0,
  validate: Number.isSafeInteger,
};
const schema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    sku: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 80,
    },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    category: { type: String, trim: true, maxlength: 100 },
    brand: { type: String, trim: true, maxlength: 100 },
    purchasePaise: money,
    retailPaise: money,
    wholesalePaise: money,
    pricing: Object,
    lots: [
      {
        _id: false,
        warehouse: String,
        batch: String,
        expiry: String,
        units: { type: Number, min: 0 },
      },
    ],
    stock: { type: Number, min: 0, default: 0, validate: Number.isSafeInteger },
    piecesPerCase: {
      type: Number,
      min: 1,
      default: 1,
      validate: Number.isSafeInteger,
    },
    casePaise: Number,
    bulkCases: { type: Number, default: 5 },
    minimum: { type: Number, default: 1 },
    hsn: String,
    gst: Number,
    expiry: String,
    image: String,
    low: Number,
    damaged: { type: Number, default: 0, min: 0 },
    expired: { type: Number, default: 0, min: 0 },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true, strict: "throw" },
);
schema.index({ tenantId: 1, sku: 1 }, { unique: true });
export const Product = mongoose.model("Product", schema);
