import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import sharp from "sharp";
import nodemailer from "nodemailer";
import { AuditEvent } from "../src/models/audit-event.js";
import { Product } from "../src/models/product.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createApp, setup } from "../src/app.js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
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
      assert(
        [status].flat().includes(r.status),
        route + " " + r.status + " " + d.error,
      );
      cookie = r.headers.get("set-cookie")?.split(";")[0] || cookie;
      return d;
    }
    try {
      await setup(tenant);
      await assert.rejects(setup(new mongoose.Types.ObjectId()), /Database belongs/);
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
      const external = await Product.create({
        ...item,
        tenantId: new mongoose.Types.ObjectId(),
      });
      await api(
        "stock",
        {
          id: external.id,
          kind: "damage",
          delta: -1,
          reason: "Scope check",
          reference: randomUUID(),
        },
        409,
      );
      assert.equal((await api("workspace")).products.length, 0);
      const batch = { mode: "create", rows: [item], commit: true };
      await api("products", batch);
      assert.equal((await api("products", batch)).errors.length, 1);

      await api("classification", { kind: "brand", name: "House" });
      await api("classification", { kind: "brand", name: "HOUSE" }, 409);
      await api("classification", { kind: "brand", previous: "House" });
      await api(
        "classification",
        { kind: "category", previous: "Snacks" },
        409,
      );
      await api("classification", {
        kind: "category",
        previous: "Snacks",
        name: "Savouries",
      });
      assert.equal((await api("workspace")).products[0].category, "Savouries");

      const current = async () => (await api("workspace")).products[0];
      const photo = await sharp({
        create: { width: 16, height: 16, channels: 3, background: "red" },
      })
        .png()
        .toBuffer();
      const version = (await current()).updatedAt;
      await api("images", { sku: "TEST", version, body: "YWJj" }, 400);
      const media = await api("images", {
        sku: "TEST",
        version,
        body: photo.toString("base64"),
      });
      const imageResponse = await fetch(
        "http://127.0.0.1:" + s.address().port + media.image,
      );
      assert.equal(imageResponse.headers.get("content-type"), "image/webp");
      const inventory = await current();
      const transfer = {
        id: inventory._id,
        version: inventory.updatedAt,
        action: "transfer",
        reference: randomUUID(),
        source: -1,
        units: 12,
        warehouse: "East",
        batch: "B1",
        expiry: "2099-12-31",
      };
      await api("lots", transfer);
      await api("lots", { ...transfer, reference: randomUUID() }, 409);
      await api("lots", {
        ...transfer,
        version: (await current()).updatedAt,
        reference: randomUUID(),
        source: 0,
        warehouse: "West",
      });
      assert.equal((await current()).lots[0].warehouse, "WEST");
      await api(
        "stock",
        {
          id: inventory._id,
          delta: -40,
          reason: "QA",
          reference: randomUUID(),
        },
        409,
      );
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
      assert.equal(final.products[0].lots[0].units, 12);
      assert(
        final.events.some((e) =>
          e.changes.some(
            (c) => c.field === "stock" && c.before === 17 && c.after === 48,
          ),
        ),
      );

      await api("orders", { ...order, name: "Another" }, 409);

      const client = {
        kind: "customer",
        name: "Buyer",
        address: "City",
        contact: "Buyer@example.invalid",
        limit: 25000,
      };
      await api("business", client);
      await api("business", client, 409);
      await api("business", {
        kind: "supplier",
        code: "S1",
        name: "Crisps supplier",
        contact: "test@example.invalid",
      });
      await api("business", {
        kind: "purchase",
        supplier: "S1",
        sku: "TEST",
        pieces: 1,
        cost: 200,
        reference: randomUUID(),
      });
      const purchase = async () =>
        (await api("workspace")).entries.find((x) => x.kind === "purchase");
      let record = await purchase();
      await api("business", {
        id: record._id,
        version: record.updatedAt,
        status: "Received",
      });
      record = await purchase();
      await api(
        "business",
        {
          id: record._id,
          version: record.updatedAt,
          payment: 201,
          reference: "B1",
        },
        400,
      );
      await api("business", {
        id: record._id,
        version: record.updatedAt,
        payment: 100,
        reference: "B1",
      });
      record = await purchase();
      assert.equal(record.data.paid, 100);
      await api(
        "business",
        {
          id: record._id,
          version: record.updatedAt,
          payment: 100,
          reference: "B1",
        },
        409,
      );
      await api("stock", {
        id: final.products[0]._id,
        delta: -1,
        reason: "QA inspection",
        reference: randomUUID(),
      });
      const adminCookie = cookie;
      const person = {
        name: "Warehouse",
        email: "staff@example.invalid",
        password: randomBytes(24).toString("hex"),
      };
      await api("staff", { ...person, role: "employee", active: true });
      cookie = "";
      const login = await api("login", person);
      await api("login", {
        ...person,
        code: new TOTP({ secret: Secret.fromBase32(login.key) }).generate(),
      });
      const employeeCookie = cookie;
      const employee = await api("workspace");
      assert.equal(employee.entries.length, 0);
      assert.equal(employee.products[0].purchasePaise, undefined);
      await api("staff", {}, 403);
      await api("classification", { kind: "brand", name: "Other" }, 403);
      await api("products", batch, 403);
      for (const [kind, delta] of [
        ["damage", -2],
        ["recover", 2],
      ]) {
        await api("stock", {
          id: employee.products[0]._id,
          kind,
          delta,
          reason: "QA inspection",
          reference: randomUUID(),
        });
        assert.equal(
          (await api("workspace")).products[0].damaged,
          delta < 0 ? 2 : 0,
        );
      }
      cookie = adminCookie;
      const staff = (await api("workspace")).staff.find(
        (x) => x.email === person.email,
      );
      await api("staff", { id: staff._id, role: "employee", active: false });
      const resetPassword = randomBytes(24).toString("hex");
      await api("staff/reset", {id:staff._id,password:resetPassword});
      await api("staff", { id: staff._id, role:"employee",active:true });
      cookie = employeeCookie;
      await api("workspace", undefined, 401);
      await api("login",person,401);
      const renewed=await api("login",{...person,password:resetPassword});
      assert.ok(renewed.key && renewed.key!==login.key);
      cookie = adminCookie;
      const keys = [randomUUID(), randomUUID()];
      const results = await Promise.all(
        keys.map((key) => api("orders", { ...order, key }, [200, 400])),
      );
      assert.equal(results.filter((r) => r.number).length, 1);
      assert.equal((await api("workspace")).products[0].stock, 17);
      const key = keys[results.findIndex((x) => x.number)];
      const original = globalThis.fetch;
      const secret = randomBytes(32).toString("hex");
      Object.assign(process.env, {
        RAZORPAY_KEY_ID: "test",
        RAZORPAY_KEY_SECRET: secret,
        RAZORPAY_WEBHOOK_SECRET: secret,
      });
      globalThis.fetch = (url, init) =>
        String(url).startsWith("https://api.razorpay.com/")
          ? Promise.resolve(
              Response.json({
                amount: 13500,
                currency: "INR",
                id: init.method === "POST" ? "order_QA" : "pay_QA",
                order_id: "order_QA",
                captured: true,
                status: "captured",
              }),
            )
          : original(url, init);
      try {
        await api("pay/start", { key });
        const verification = {
          key,
          razorpay_payment_id: "pay_QA",
          razorpay_signature: createHmac("sha256", secret)
            .update("order_QA|pay_QA")
            .digest("hex"),
        };
        await api(
          "pay/verify",
          { ...verification, razorpay_signature: "bad" },
          403,
        );

        const body = JSON.stringify({
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                amount: 13500,
                currency: "INR",
                id: "pay_QA",
                order_id: "order_QA",
                captured: true,
                status: "captured",
              },
            },
          },
        });
        const webhook = (signature) =>
          original(
            "http://127.0.0.1:" + s.address().port + "/api/pay/webhook",
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-razorpay-signature": signature,
              },
              body,
            },
          );
        assert.equal((await webhook("bad")).status, 403);
        assert.equal(
          (
            await webhook(
              createHmac("sha256", secret).update(body).digest("hex"),
            )
          ).status,
          200,
        );
        for (let i = 0; i < 2; i++)
          assert.equal((await api("pay/verify", verification)).paid, 13500);
        assert.equal(
          (await api("workspace")).events.filter(
            (x) => x.action === "payment.captured",
          ).length,
          1,
        );
      } finally {
        globalThis.fetch = original;
      }

      await api("business", {
        kind: "quotation",
        reference: randomUUID(),
        name: "QA",
        contact: "buyer",
        address: "City",
        lines: [{ sku: "TEST", pieces: 7, cases: 0 }],
        validUntil: "2099-01-01",
        discount: 0,
        interstate: false,
      });
      assert.equal((await current()).stock, 17);
      const sold = async () =>
        (await api("workspace")).entries.find(
          (x) => x.kind === "order" && x.data.paymentId,
        );
      async function update(change, status = 200) {
        const record = await sold();
        await api(
          "business",
          { id: record._id, version: record.updatedAt, ...change },
          status,
        );
      }
      await update({ status: "Confirmed" });
      await update({ shipment: { carrier: "Post", tracking: "ZX01" } });
      assert.equal((await api("track", { key })).shipment.tracking, "ZX01");
      process.env.SHIPMENT_WEBHOOK_SECRET=randomBytes(32).toString("hex");
      const event={eventId:"carrier-qa-1",carrier:"Post",tracking:"ZX01",status:"Delivered",occurredAt:new Date().toISOString()};
      const body=JSON.stringify(event);
      const deliver=signature=>fetch("http://127.0.0.1:"+s.address().port+"/api/shipping/webhook",{method:"POST",headers:{"content-type":"application/json","x-shipment-signature":signature},body});
      assert.equal((await deliver("bad")).status,403);
      const signature=createHmac("sha256",process.env.SHIPMENT_WEBHOOK_SECRET).update(body).digest("hex");
      assert.equal((await (await deliver(signature)).json()).applied,true);
      assert.equal((await (await deliver(signature)).json()).duplicate,true);
      assert.equal((await sold()).data.status,"Delivered");
      await update({ returnUnits: 7, sku: "TEST", reason: "Unopened" });
      assert.equal((await current()).stock, 24);
      await update({ returnUnits: 25, sku: "TEST", reason: "Excess" }, 409);
      await update({ status: "Returned" });
      assert.equal((await current()).stock, 48);
      assert.equal((await current()).lots[0].units, 12);
      assert.equal((await sold()).data.refund, 13500);
      await update({ status: "Returned" }, 400);
      // Refund is initiated only after explicit opt-in and under an admin session.
      process.env.RAZORPAY_REFUNDS_ENABLED="true";
      const captured=await sold();
      const fetchBefore=globalThis.fetch;
      let receipt, calls=0;
      const remoteRefund=()=>({receipt,amount:13500,currency:"INR",id:"rfnd_QA",payment_id:"pay_QA",status:"processed"});
      globalThis.fetch=(url,init)=>{
        if(String(url).startsWith("https://api.razorpay.com/") && String(url).endsWith("/refund")){
          calls++;
          const body=JSON.parse(init.body);
          assert.equal(init.headers["X-Refund-Idempotency"],body.receipt);
          if (receipt) assert.equal(receipt,body.receipt);
          receipt=body.receipt;
          if(calls===1)throw Error("Response lost");
          return Promise.resolve(Response.json(remoteRefund()));
        }
        return fetchBefore(url,init);
      };
      try {
        await api("pay/refund",{id:captured._id,version:captured.updatedAt},500);
        const pendingRefund=await sold();
        assert.equal(pendingRefund.data.refund,13500);
        assert.equal(pendingRefund.data.gatewayRefunds[0].receipt,receipt);
        await api("business",{id:pendingRefund._id,version:pendingRefund.updatedAt,refundReference:"manual"},409);
        await api("pay/refund",{id:captured._id,version:pendingRefund.updatedAt});
        assert.equal((await sold()).data.refund,0);
        assert.equal((await sold()).data.refunded,13500);
        const duplicate=await sold();
        await api("pay/refund",{id:duplicate._id,version:duplicate.updatedAt},409);
        assert.equal(calls,2);
      } finally {globalThis.fetch=fetchBefore}
      const quotation = (await api("workspace")).entries.find(x=>x.kind==="quotation");
      const conversion={kind:"convertQuotation",id:quotation._id,version:quotation.updatedAt,reference:randomUUID()};
      const stockBefore=(await current()).stock;
      await api("business",conversion);
      assert.equal((await current()).stock,stockBefore-7);
      await api("business",conversion,409);
      const converted=(await api("workspace")).entries.find(x=>x.kind==="order"&&x.data.sourceQuotation===quotation.data.number);
      assert.ok(converted);
      await api("business",{id:converted._id,version:converted.updatedAt,status:"Cancelled"});
      assert.equal((await current()).stock,stockBefore);
      const transport = nodemailer.createTransport;
      try {
        let mailCode;
        process.env.SMTP_URL = "smtp://example.invalid";
        process.env.SMTP_FROM = "store@example.invalid";
        nodemailer.createTransport = () => ({
          sendMail: async (msg) => {
            assert.equal(msg.to, identity.email);
            mailCode = msg.text.match(/\d{6}/)[0];
          },
        });
        await api("business", {
          kind: "settings",
          company: "QA",
          address: "City",
          terms: "Test",
          gstin: "",
          logo: "",
          emailOtpEnabled: true,
        });
        await api("login", { ...identity, name: "Unknown" }, 400);
        assert.equal((await api("login", identity)).mail, true);
        await api("login", { ...identity, mailCode: "000000" }, 401);
        assert.deepEqual(await api("login", { ...identity, mailCode }), {
          verify: true,
        });
        const nextCode = new TOTP({
          secret: Secret.fromBase32(enrollment.key),
        }).generate({ timestamp: Date.now() + 30000 });
        await api("login", { ...identity, mailCode, code: nextCode });
        await api("login", { ...identity, mailCode }, 401);

        const product = await current();
        const rule = {
          id: product._id,
          version: product.updatedAt,
          tiers: [{ minimum: 7, price: 400 }],
          percent: 10,
          start: "2020-01-01",
          end: "2099-01-01",
        };
        await api(
          "pricing",
          { ...rule, tiers: [{ minimum: 7, price: 600 }] },
          400,
        );
        await api("pricing", rule);
        const offer = (await api("catalog")).products[0];
        assert.equal(offer.retailPaise, 450);
        assert.equal(offer.tiers[0].price, 360);
        const refreshedAdminCookie=cookie;
        cookie = "";
        const email = identity.email;
        await api("customer/code", { email });
        await api("customer/verify", { email, code: "000000" }, 401);
        await api("customer/verify", { email, code: mailCode });
        await api("customer/verify", { email, code: mailCode }, 401);
        await api("workspace", undefined, 401);
        assert.equal((await api("customer")).orders.length, 0);
        assert.deepEqual((await api("customer/wishlist",{sku:"TEST",saved:true})).wishlist,["TEST"]);
        assert.deepEqual((await api("customer")).wishlist,["TEST"]);
        await api("customer/wishlist",{sku:"OTHER",saved:true},409);
        assert.deepEqual((await api("customer/wishlist",{sku:"TEST",saved:false})).wishlist,[]);
        const discounted = {
          ...order,
          key: randomUUID(),
          lines: [{ sku: "TEST", pieces: 7, cases: 0, amount: 2520 }],
          expected: 2520,
        };
        await api("orders", discounted);
        assert.equal((await api("customer")).orders[0].total, 2520);
        await api("customer/logout", {});
        assert.equal((await api("customer")).signedIn, false);
        cookie = refreshedAdminCookie;
        await api("business",{kind:"customer", name:"Buyer",contact:"test@example.invalid",address:"City",limit:3000,enforceCredit:true});
        const pending = await api("orders",{...discounted,key:randomUUID()});
        const rows = (await api("workspace")).entries.filter(e=>e.kind==="order"&&e.data.status==="Pending"&&e.data.total===2520);
        assert.equal(rows.length,2);
        for(const row of rows) await api("business",{id:row._id,version:row.updatedAt,status:"Confirmed"});
        const ready = (await api("workspace")).entries.filter(e=>e.kind==="order"&&e.data.status==="Confirmed"&&e.data.total===2520);
        const responses = await Promise.all(ready.map(row=>api("business",{id:row._id,version:row.updatedAt,shipment:{carrier:"Local",tracking:"SHIP-"+row._id}},[200,409])));
        assert.equal(responses.filter(x=>x.ok).length,1);
        const blocked=(await api("workspace")).entries.find(e=>e.kind==="order"&&e.data.status==="Confirmed"&&e.data.total===2520);
        await api("business",{id:blocked._id,version:blocked.updatedAt,payment:2520,reference:"LOCAL-1"});
        const paid=(await api("workspace")).entries.find(e=>e._id===blocked._id);
        await api("business",{id:paid._id,version:paid.updatedAt,shipment:{carrier:"Local",tracking:"PAID"}});
        const firstPage=await api("audit?limit=2");
        assert.equal(firstPage.events.length,2);
        assert.ok(firstPage.next);
        const secondPage=await api("audit?limit=2&before="+firstPage.next);
        assert.notEqual(firstPage.events[0]._id,secondPage.events[0]._id);
        const verified=await api("audit/verify",{});
        assert.equal(verified.valid,true,JSON.stringify(verified));
        assert.ok(verified.checked>20);
        const event=await AuditEvent.findOne({tenantId:tenant,sequence:1});
        await AuditEvent.collection.updateOne({_id:event._id},{$set:{action:"tampered"}});
        assert.equal((await api("audit/verify",{})).valid,false);
        await AuditEvent.collection.updateOne({_id:event._id},{$set:{action:event.action}});
        assert.equal((await api("audit/verify",{})).valid,true);
        const folder=mkdtempSync(join(tmpdir(),"audit-checkpoint-"));
        try {
          const uri=new URL(process.env.TEST_REPLICA_URI);
          uri.pathname="/"+name;
          const env={...process.env,MONGODB_URI:uri.toString(),TENANT_ID:String(tenant),WEB_ORIGIN:"http://127.0.0.1:3000",NODE_ENV:"development"};
          const run=(script,...args)=>spawnSync(process.execPath,[script,...args],{env,encoding:"utf8"});
          let result=run("scripts/preflight.mjs");
          assert.equal(result.status,0,result.stderr);
          result=run("scripts/audit-checkpoint.mjs",join(folder,"first.json"));
          assert.equal(result.status,0,result.stderr);
          result=run("scripts/audit-checkpoint.mjs",join(folder,"second.json"),join(folder,"first.json"));
          assert.equal(result.status,0,result.stderr);
          result=run("scripts/audit-checkpoint.mjs",join(folder,"first.json"));
          assert.notEqual(result.status,0);
        }finally{rmSync(folder,{recursive:true,force:true})}

      } finally {
        nodemailer.createTransport = transport;
      }
    } finally {
      s.close();
      if (mongoose.connection.name === name)
        await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  },
);
