import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createApp, setup } from "../src/app.js";
import { randomBytes, randomUUID } from "node:crypto";
import { TOTP, Secret } from "otpauth";
const tenant = new mongoose.Types.ObjectId();
test("deny unauthenticated workspace and cross-origin writes", async () => {
  mongoose.set("bufferCommands", false);
  const s = createApp(tenant).listen(0, "127.0.0.1");
  await new Promise((resolve) => s.once("listening", resolve));
  try {
    const url = "http://127.0.0.1:" + s.address().port + "/api/";
    assert.equal((await fetch(url + "workspace")).status, 401);
    assert.equal(
      (
        await fetch(url + "products", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Store": "1",
            Origin: "https://wrong.invalid",
          },
          body: "{}",
        })
      ).status,
      403,
    );
  } finally {
    s.close();
  }
});
test(
  "replica set: enroll, reject replay, import, sell, restock, audit",
  { skip: !process.env.TEST_REPLICA_URI },
  async () => {
    const name = "ss_test_" + randomBytes(8).toString("hex");
    await mongoose.connect(process.env.TEST_REPLICA_URI, { dbName: name });
    const identity = {
      name: "QA",
      email: "qa@example.invalid",
      password: randomBytes(24).toString("hex"),
    };
    Object.assign(process.env, {
      ADMIN_NAME: identity.name,
      SUPER_ADMIN_EMAIL: identity.email,
      INITIAL_PASSWORD: identity.password,
      AUTH_SECRET: randomBytes(32).toString("hex"),
    });
    const s = createApp(tenant).listen(0, "127.0.0.1");
    await new Promise((resolve) => s.once("listening", resolve));
    let cookie = "";
    async function api(route, body, status = 200) {
      const r = await fetch(
        "http://127.0.0.1:" + s.address().port + "/api/" + route,
        {
          method: body ? "POST" : "GET",
          headers: {
            "content-type": "application/json",
            "x-store": "1",
            cookie,
          },
          body: JSON.stringify(body),
        },
      );
      const d = await r.json();
      assert.equal(r.status, status, d.error);
      cookie = r.headers.get("set-cookie")?.split(";")[0] || cookie;
      return d;
    }
    try {
      await setup(tenant);
      const enrollment = await api("login", identity);
      const code = new TOTP({
        secret: Secret.fromBase32(enrollment.key),
      }).generate();
      await api("login", { ...identity, code });
      await api("login", { ...identity, code }, 401);
      const item = {
        sku: "TEST",
        name: "Crisps",
        category: "Snacks",
        purchasePaise: 200,
        retailPaise: 500,
        casePaise: 10000,
        wholesalePaise: 9000,
        piecesPerCase: 24,
        bulkCases: 5,
        stock: 48,
      };
      const batch = { mode: "create", rows: [item], commit: true };
      await api("products", batch);
      assert.equal((await api("products", batch)).errors.length, 1);
      const order = {
        key: randomUUID(),
        name: "Buyer",
        address: "City",
        contact: "test@example.invalid",
        lines: [{ sku: "TEST", cases: 1, pieces: 7, amount: 13500 }],
        expected: 13500,
      };
      await api("orders", order);
      await api("orders", order);
      const d = await api("workspace");
      assert.equal(d.products[0].stock, 17);
      const o = d.entries.find((x) => x.kind === "order");
      await api("business", {
        id: o._id,
        version: o.updatedAt,
        status: "Cancelled",
      });
      const final = await api("workspace");
      assert.equal(final.products[0].stock, 48);
      assert(
        final.events.some((e) =>
          e.changes.some(
            (c) => c.field === "stock" && c.before === 17 && c.after === 48,
          ),
        ),
      );
    } finally {
      s.close();
      if (mongoose.connection.name === name)
        await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  },
);
