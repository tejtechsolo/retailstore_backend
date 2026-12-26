import mongoose from "mongoose";
const schema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },
    role: {
      type: String,
      enum: ["super_admin", "tenant_admin", "manager", "employee"],
      required: true,
    },
    active: { type: Boolean, default: true },
    passwordHash: { type: String, required: true, select: false },
    seed: { type: String, select: false },
    credentialRevision: { type: Number, default: 0 },
    lastStep: { type: Number, default: 0 },
    sessionHash: { type: String, select: false },
    expires: Date,
    mailHash: { type: String, select: false },
    mailUntil: Date,
  },
  { timestamps: true, strict: "throw" },
);
schema.index({ email: 1 }, { unique: true });
export const Staff = mongoose.model("Staff", schema);
