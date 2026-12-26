import mongoose from "mongoose";
const schema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    actorId: { type: mongoose.Schema.Types.ObjectId, immutable: true },
    action: { type: String, required: true, maxlength: 100, immutable: true },
    resourceType: {
      type: String,
      required: true,
      maxlength: 80,
      immutable: true,
    },
    resourceId: { type: String, maxlength: 100, immutable: true },
    outcome: {
      type: String,
      enum: ["success", "denied", "failure"],
      required: true,
      immutable: true,
    },
    requestId: { type: String, maxlength: 100, immutable: true },
    changes: {
      type: [
        new mongoose.Schema(
          {
            field: { type: String, required: true, maxlength: 100 },
            before: { type: mongoose.Schema.Types.Mixed, default: null },
            after: { type: mongoose.Schema.Types.Mixed, default: null },
          },
          { _id: false, strict: "throw" },
        ),
      ],
      default: [],
      immutable: true,
    },
    sequence: { type: Number, immutable: true },
    previousDigest: { type: String, immutable: true },
    digest: { type: String, immutable: true },
    occurredAt: { type: Date, default: Date.now, immutable: true },
  },
  { strict: "throw", versionKey: false },
);
schema.index({ tenantId: 1, occurredAt: -1 });
schema.index({ tenantId: 1, actorId: 1, occurredAt: -1 });
schema.index({ tenantId: 1, sequence: 1 }, {
  unique: true, partialFilterExpression: { sequence: { $exists: true } }
});
export const AuditEvent = mongoose.model("AuditEvent", schema);
