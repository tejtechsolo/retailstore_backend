import { randomBytes } from "node:crypto";
import { open } from "node:fs/promises";
import { z } from "zod";
const out = process.argv[2];
if (!out || !out.endsWith(".env")) throw Error("Supply a new .env output path");
const email = z.email().parse(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
const name = z.string().trim().min(1).max(120).parse(process.env.ADMIN_NAME);
const origin = new URL(process.env.WEB_ORIGIN);
if (!["https:","http:"].includes(origin.protocol) || origin.origin !== process.env.WEB_ORIGIN ||
    (origin.protocol !== "https:" && !["localhost","127.0.0.1"].includes(origin.hostname))) throw Error("Use the exact HTTPS origin, or loopback for development");
const uri = process.env.MONGODB_URI || "";
// Require a dedicated explicitly named database rather than the driver default.
if (!/^mongodb(?:\+srv)?:\/\/[^/]+\/[a-zA-Z0-9_-]+(?:\?.*)?$/.test(uri)) throw Error("Supply a MongoDB URI with a dedicated database name");
const random = n => randomBytes(n).toString("hex");
const values = { NODE_ENV: origin.protocol === "https:" ? "production" : "development",
  WEB_ORIGIN: origin.origin, MONGODB_URI: uri, PORT: z.coerce.number().int().min(1024).max(65535).parse(process.env.PORT || 4000),
  TENANT_ID: random(12), AUTH_SECRET: random(32), AUDIT_SECRET: random(32),
  SUPER_ADMIN_EMAIL: email, ADMIN_NAME: name, INITIAL_PASSWORD: random(24),
  SMTP_URL: "", SMTP_FROM: "", RAZORPAY_KEY_ID: "", RAZORPAY_KEY_SECRET: "", RAZORPAY_WEBHOOK_SECRET: "", RAZORPAY_REFUNDS_ENABLED: "false", SHIPMENT_WEBHOOK_SECRET: "",
};
// dotenv quotes preserve special characters. Reject quotes/newline instead of writing ambiguous values.
for (const value of Object.values(values)) if (/["\r\n]/.test(String(value))) throw Error("Configuration contains unsupported characters");
const file = await open(out, "wx", 0o600);
try { await file.writeFile(Object.entries(values).map(([k,v])=>k+'="'+v+'"').join("\n")+"\n"); }
finally { await file.close(); }
console.log("Created private tenant configuration. Keep the generated password and keys out of Git.");
