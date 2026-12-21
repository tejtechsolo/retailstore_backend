import "dotenv/config";
import mongoose from "mongoose";
import { createApp, setup } from "./app.js";
const env = process.env;
if (
  !env.MONGODB_URI ||
  !env.WEB_ORIGIN ||
  !mongoose.isObjectIdOrHexString(env.TENANT_ID) ||
  !(env.AUTH_SECRET?.length >= 32)
)
  throw Error("Check deployment configuration");
const tenantId = new mongoose.Types.ObjectId(env.TENANT_ID);
await mongoose.connect(env.MONGODB_URI);
await setup(tenantId);
const server = createApp(tenantId).listen(
  Number(env.PORT || 4000),
  "127.0.0.1",
);
process.on("SIGTERM", () => server.close(() => mongoose.disconnect()));
