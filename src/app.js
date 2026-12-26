import { runTransaction } from "./services/transactions.js";
import { shipping } from "./services/shipping.js";
import {activeRefund,refundEnabled} from "./services/refunds.js";
import { Deployment } from "./models/deployment.js";
import { AuditHead } from "./models/audit-head.js";
import { inspectChain, signingKey, genesis } from "./services/audit-integrity.js";
import { enforceDispatch } from "./services/credit-policy.js";
import { shoppers } from "./services/shopper.js";
import { rates, prices, validateTiers } from "./services/pricing.js";
import { creditNote } from "./services/credits.js";
import {
  warehouses,
  available,
  loose,
  pick,
  restore,
} from "./services/lots.js";
import { media } from "./services/media.js";
import { classifications } from "./services/classification.js";
import { payments, enabled } from "./services/razorpay.js";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import cookies from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import { Product } from "./models/product.js";
import { Staff } from "./models/staff.js";
import { AuditEvent } from "./models/audit-event.js";
import { StockMovement } from "./models/stock-movement.js";
import { recordAudit } from "./services/audit.js";
import { adjustStock } from "./services/inventory.js";
import { archiveProduct } from "./services/products.js";
import { auth, provision, owner, mailReady, replaceCredentials } from "./auth.js";
import { bill, quote, ensure, text, image, preview } from "./domain.js";
const Id = mongoose.Schema.Types.ObjectId;
const book = new mongoose.Schema(
  { tenantId: Id, kind: String, key: String, data: Object },
  { timestamps: true },
);
book.index({ tenantId: 1, kind: 1, key: 1 }, { unique: true });
const Entry = mongoose.model("Entry", book);
export async function setup(tenantId) {
  await Promise.all(
    [Product, Staff, AuditEvent, AuditHead, Entry, StockMovement, Deployment].map((m) => m.init()),
  );
  const bound = await Deployment.findById("store");
  if (!bound) {
    // Refuse to initialize a new tenant on a database containing another store.
    for (const model of [Staff, Product, Entry, AuditEvent, StockMovement])
      ensure(!(await model.exists({tenantId:{$ne:tenantId}})), "Database already belongs to another tenant", 409);
    await Deployment.updateOne({_id:"store"},{$setOnInsert:{tenantId}},{upsert:true});
  }
  const deployment = await Deployment.findById("store");
  ensure(String(deployment.tenantId) === String(tenantId),"Database belongs to another tenant",409);
  await AuditHead.updateOne({ tenantId }, { $setOnInsert: { sequence: 0, digest: genesis } }, { upsert: true });
  if (
    !(await Staff.exists({ tenantId, email: owner(), role: "super_admin" }))
  ) {
    await runTransaction(mongoose.connection, async (session) => {
      if (await Staff.exists({tenantId,email:owner(),role:"super_admin"}).session(session)) return;
      const actor = await provision(tenantId, {
        name:process.env.ADMIN_NAME, email:owner(),password:process.env.INITIAL_PASSWORD,role:"super_admin"
      });
      await actor.save({ session });
      await recordAudit({
        tenantId,
        actorId: actor.id,
        resourceType: "staff",
        action: "bootstrap",
        resourceId: actor.id,
        outcome: "success",
        after: actor.toObject(),
        session,
      });
    });
  }
}
const admins = ["super_admin", "tenant_admin"],
  management = [...admins, "manager"];
const oid = z.string().regex(/^[a-f\d]{24}$/i);
export function createApp(tenantId) {
  const app = express(),
    scope = { tenantId };
  const settings = async () =>
    (await Entry.findOne({ ...scope, kind: "settings" }))?.data || {
      company: "Stock & Snack",
      emailOtpEnabled: false,
    };
  const audit = (
    r,
    action,
    resourceType,
    resourceId,
    before,
    after,
    session,
    outcome = "success",
  ) =>
    recordAudit({
      tenantId,
      actorId: r.actor?._id,
      action,
      resourceType,
      resourceId: String(resourceId || ""),
      requestId: r.rid,
      outcome,
      before,
      after,
      session,
    });
  const tx = (fn) => runTransaction(mongoose.connection, fn);
  const gate = (r, roles = admins) =>
    ensure(r.actor && roles.includes(r.actor.role), "Access denied", 403);
  app.disable("x-powered-by");
  app.use(
    helmet(),
    cookies(),
    (r, res, next) => {
      r.rid = randomUUID();
      res.set("Cache-Control", "no-store");
      next();
    },
    express.json({
      limit: "1mb",
      verify: (req, res, buf) => {
        if (["/api/pay/webhook","/api/shipping/webhook"].includes(req.path)) req.rawBody = buf;
      },
    }),
  );
  app.get("/health", (r, res) =>
    res.sendStatus(mongoose.connection.readyState === 1 ? 200 : 503),
  );
  app.use("/api", (r, res, next) => {
    if (
      r.method !== "GET" &&
      !(
        ["/api/pay/webhook","/api/shipping/webhook"].includes(r.originalUrl.split("?")[0]) &&
        r.is("application/json")
      )
    )
      ensure(
        r.is("application/json") &&
          r.get("X-Store") === "1" &&
          (!r.get("origin") || r.get("origin") === process.env.WEB_ORIGIN),
        "Invalid origin",
        403,
      );
    next();
  });
  auth(app, tenantId, settings, audit);
  const buyerFor = shoppers(app, { scope, tx, audit, Entry });
  media(app, { scope, Entry, tx, audit, gate });
  app.get("/api/catalog", async (r, res) => {
    const products = await Product.find({ ...scope, archived: false })
      .select(
        "sku name brand category retailPaise wholesalePaise casePaise minimum piecesPerCase bulkCases image gst stock expiry lots pricing",
      )
      .lean();
    res.json({
      company: (await settings()).company,
      online: enabled(),
      customerLogin: mailReady(),
      products: products.map(({ stock, expiry, lots, ...p }) => ({
        ...rates(p),
        available:
          available({ stock, lots }) >= p.minimum &&
          (!expiry || expiry >= new Date().toISOString().slice(0, 10)),
      })),
    });
  });
  const checkout = rateLimit({ windowMs: 60000, limit: 25 });
  payments(app, { scope, Entry, tx, audit, checkout, gate });
  shipping(app,{scope,Entry,tx,audit});
  app.post("/api/orders", checkout, async (r, res) => {
    const b = z
      .object({
        key: z.uuid(),
        name: text,
        contact: text,
        address: text,
        lines: z
          .array(
            z.object({
              sku: text.toUpperCase(),
              cases: z.number(),
              pieces: z.number(),
              amount: z.number(),
            }),
          )
          .min(1)
          .max(50),
        discount: z.number().default(0),
        interstate: z.boolean().default(false),
      })
      .parse(r.body);
    const buyer = await buyerFor(r);
    if (b.discount) gate(r, management);
    const key = createHash("sha256").update(b.key).digest("hex");
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(b))
      .digest("hex");
    const result = await tx(async (session) => {
      const prior = await Entry.findOne({
        ...scope,
        kind: "order",
        key,
      }).session(session);
      if (prior) {
        ensure(
          prior.data.fingerprint === fingerprint,
          "Checkout key already used for a different order",
          409,
        );
        return prior.data;
      }
      const seen = new Set(),
        lines = [];
      for (const l of b.lines) {
        const p = await Product.findOne({
          ...scope,
          sku: l.sku,
          archived: false,
        }).session(session);
        ensure(p && !seen.has(p.sku), "Unavailable or repeated SKU");
        seen.add(p.sku);
        const line = quote(rates(p.toObject()), l);
        ensure(
          line.amount === l.amount,
          "Price changed. Refresh the catalog.",
          409,
        );
        ensure(
          l.cases === 0 || l.cases * p.piecesPerCase <= p.stock,
          "Insufficient stock",
        );
        lines.push(line);
        line.picks = await move(r, p, -line.units, "Sale", key, session);
      }
      const amounts = bill(lines, b.discount);
      ensure(
        r.body.expected === amounts.total,
        "Total changed. Reload before ordering.",
        409,
      );
      const counter = await Entry.findOneAndUpdate(
        { ...scope, kind: "counter", key: "invoice" },
        { $inc: { "data.next": 1 } },
        { upsert: true, new: true, session },
      );
      const { emailOtpEnabled, ...seller } = await settings();
      const data = {
        ...amounts,
        fingerprint,
        buyer: buyer?.key,
        seller,
        name: b.name,
        contact: b.contact,
        address: b.address,
        interstate: b.interstate,
        number: "SS-" + String(counter.data.next).padStart(6, "0"),
        paid: 0,
        status: "Pending",
        date: new Date(),
      };
      const [o] = await Entry.create([{ ...scope, kind: "order", key, data }], {
        session,
      });
      await audit(r, "checkout", "order", o.id, null, data, session);
      return data;
    });
    res.json({
      number: result.number,
      total: result.total,
      status: result.status,
    });
  });
  app.post("/api/track", checkout, async (r, res) => {
    const o = await Entry.findOne({
      ...scope,
      kind: "order",
      key: createHash("sha256")
        .update(z.uuid().parse(r.body.key))
        .digest("hex"),
    });
    ensure(o, "Unknown reference", 404);
    const { number, total, status, paid } = o.data;
    res.json({
      number,
      total: total - (o.data.credited || 0),
      status,
      paid,
      shipment: o.data.shipment,
      refund: o.data.refund,
      refunded: o.data.refunded,
    });
  });
  async function move(
    r,
    p,
    delta,
    reason,
    ref,
    session,
    allocations = [],
    offset = 0,
  ) {
    const before = p.stock,
      prior = p.toObject().lots;
    const picks =
      delta < 0 ? pick(p, -delta) : restore(p, allocations, offset, delta);
    p.stock += delta;
    ensure(p.stock >= 0 && p.stock <= 100000000, "Stock out of range");
    await p.save({ session });
    await StockMovement.create(
      [
        {
          tenantId,
          actorId: r.actor?._id,
          productId: p.id,
          reason,
          reference: ref + "-" + p.id,
          delta,
        },
      ],
      { session },
    );
    await audit(
      r,
      reason,
      "product",
      p.id,
      { stock: before, lots: prior },
      { stock: p.stock, lots: p.toObject().lots },
      session,
    );
    return picks;
  }
  app.use("/api", (r, res, next) => {
    ensure(r.actor, "Sign in required", 401);
    next();
  });
  prices(app, { scope, tx, audit, gate });
  warehouses(app, { scope, tx, audit });
  const listLabels = classifications(app, { Entry, scope, tx, audit, gate });
  app.get("/api/audit", async (r,res) => {
    gate(r);
    const query = z.object({ before: oid.optional(), action: z.string().max(100).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100) }).parse(r.query);
    const filter = { ...scope, ...(query.before ? { _id: { $lt: query.before } } : {}),
      ...(query.action ? { action: query.action } : {}) };
    const rows = await AuditEvent.find(filter).sort({ _id: -1 }).limit(query.limit + 1).lean();
    res.json({ events: rows.slice(0,query.limit), next: rows.length > query.limit ? rows[query.limit-1]._id : null });
  });
  app.post("/api/audit/verify", async (r,res) => {
    gate(r,["super_admin"]);
    const result = await tx(async session => {
      const head = await AuditHead.findOne(scope).session(session).lean();
      const legacy = await AuditEvent.countDocuments({ ...scope, sequence: { $exists: false } }).session(session);
      const cursor = AuditEvent.find({ ...scope, sequence: { $exists: true } }).sort({ sequence: 1 }).session(session).lean().cursor();
      try { return await inspectChain(cursor,head,signingKey(),legacy); }
      finally { await cursor.close(); }
    });
    res.json(result);
  });
  app.get("/api/workspace", async (r, res) => {
    const { role, name } = r.actor,
      admin = admins.includes(role),
      manager = management.includes(role),
      root = role === "super_admin";
    const entries = manager
      ? await Entry.find({
          ...scope,
          kind: {
            $in: ["quotation", "customer", "supplier", "purchase", "order"],
          },
        })
          .sort({ _id: -1 })
          .lean()
      : [];
    const products = await Product.find({ ...scope, archived: false })
      .sort({ name: 1 })
      .select(manager ? "" : "-purchasePaise")
      .lean();
    res.json({
      role,
      name,
      products,
      entries,
      labels: admin ? await listLabels(products) : undefined,
      settings: root ? await settings() : undefined,
      mailReady: root && mailReady(),
      gatewayRefunds: admin && enabled() && refundEnabled(),
      staff: root
        ? await Staff.find(scope).select("name email role active credentialRevision")
        : [],
      events: admin
        ? await AuditEvent.find(scope).sort({ _id: -1 }).limit(500)
        : [],
      moves: await StockMovement.find(scope).sort({ _id: -1 }).limit(500),
    });
  });
  app.post("/api/products", async (r, res) => {
    gate(r);
    const { rows, mode, commit, versions } = r.body;
    const result = await tx(async (session) => {
      const map = new Map(
        (await Product.find(scope).session(session)).map((p) => [p.sku, p]),
      );
      const check = preview(rows, map, mode);
      if (check.errors.length || !commit) {
        await audit(
          r,
          check.errors.length ? "import.reject" : "import.preview",
          "import",
          "",
          null,
          null,
          session,
          check.errors.length ? "failure" : "success",
        );
        return check;
      }
      for (const values of check.valid) {
        const old = map.get(values.sku),
          before = old?.toObject();
        if (old)
          ensure(
            versions?.[values.sku] === old.updatedAt.toISOString(),
            "Product changed. Refresh before updating.",
            409,
          );
        const p = old || new Product(scope),
          delta = values.stock - p.stock;
        ensure(
          loose(p) + delta >= 0,
          "Stock cannot fall below allocated batches",
          409,
        );
        validateTiers(p.pricing?.tiers, values.retailPaise);
        p.set(values);
        await p.save({ session });
        if (delta)
          await StockMovement.create(
            [
              {
                tenantId,
                actorId: r.actor.id,
                productId: p.id,
                delta,
                reason: "Catalog " + mode,
                reference: r.rid + "-" + p.id,
              },
            ],
            { session },
          );
        await audit(
          r,
          "product." + mode,
          "product",
          p.id,
          before,
          p.toObject(),
          session,
        );
      }
      return { saved: check.valid.length };
    });
    res.json(result);
  });
  app.post("/api/archive", async (r, res) => {
    gate(r);
    await archiveProduct(r.actor, oid.parse(r.body.id));
    res.json({ ok: true });
  });
  app.post("/api/stock", async (r, res) => {
    const { id, delta, reason, reference, kind } = z
      .object({
        id: oid,
        delta: z.number().int().min(-100000000).max(100000000).refine(Boolean),
        kind: z
          .enum(["damage", "recover", "expire", "adjust"])
          .default("adjust"),
        reason: text,
        reference: z.uuid(),
      })
      .parse(r.body);
    await adjustStock({
      tenantId,
      actorId: r.actor.id,
      productId: id,
      kind,
      delta,
      reason,
      reference,
    });
    res.json({ ok: true });
  });
  app.post("/api/business", async (r, res) => {
    gate(r, management);
    const b = r.body;
    await tx(async (session) => {
      const write = async (kind, key, data) => {
        const old = await Entry.findOneAndUpdate(
          { ...scope, kind, key },
          { $set: { data } },
          { upsert: true, session },
        );
        await audit(r, kind + ".save", kind, key, old?.data, data, session);
      };

      if (b.kind === "quotation") {
        const key = z.uuid().parse(b.reference);
        ensure(
          !(await Entry.exists({ ...scope, kind: "quotation", key }).session(
            session,
          )),
          "Quotation already saved",
          409,
        );
        const requested = z
          .array(z.object({ sku: text, pieces: z.number(), cases: z.number() }))
          .min(1)
          .max(50)
          .parse(b.lines);
        const lines = [];
        for (const line of requested) {
          const p = await Product.findOne({
            ...scope,
            sku: line.sku,
            archived: false,
          }).session(session);
          ensure(
            p && !lines.some((l) => l.sku === line.sku),
            "Choose distinct active products",
          );
          lines.push(
            quote(rates({ ...p.toObject(), stock: available(p) }), line),
          );
        }
        const validUntil = z.iso.date().parse(b.validUntil);
        ensure(
          validUntil >= new Date().toISOString().slice(0, 10),
          "Choose a current or future date",
        );
        const { emailOtpEnabled, ...seller } = await settings();
        return write("quotation", key, {
          ...bill(lines, b.discount),
          seller,
          number: "QT-" + key.slice(0, 13).toUpperCase(),
          name: text.parse(b.name),
          contact: text.parse(b.contact),
          address: text.parse(b.address),
          date: new Date(),
          validUntil,
          status: "Quotation",
          paid: 0,
          interstate: z.boolean().parse(b.interstate),
        });
      }
      if (b.kind === "convertQuotation") {
        const quotation = await Entry.findOne({...scope,kind:"quotation",_id:oid.parse(b.id)}).session(session);
        ensure(quotation && quotation.updatedAt.toISOString()===b.version && quotation.data.status==="Quotation","Quotation already converted or changed",409);
        const old = quotation.data;
        ensure(old.validUntil>=new Date().toISOString().slice(0,10),"Quotation expired",409);
        const key=createHash("sha256").update(z.uuid().parse(b.reference)).digest("hex");
        const lines=[];
        for(const l of old.lines){
          const p=await Product.findOne({...scope,sku:l.sku,archived:false}).session(session);
          ensure(p,"Product unavailable",409);
          const current=quote(rates(p.toObject()),l);
          ensure(current.units===l.units,"Pack size changed. Create a new quotation.",409);
          lines.push({...l,cost:current.cost,picks:await move(r,p,-l.units,"Quotation sale",key,session)});
        }
        const counter=await Entry.findOneAndUpdate({...scope,kind:"counter",key:"invoice"},{$inc:{"data.next":1}},{upsert:true,returnDocument:"after",session});
        const number="SS-"+String(counter.data.next).padStart(6,"0");
        const {validUntil,...details}=old;
        const data={...details,lines,number,status:"Pending",paid:0,date:new Date(),sourceQuotation:old.number};
        const [order]=await Entry.create([{...scope,kind:"order",key,data}],{session});
        quotation.data={...old,status:"Converted",convertedOrder:number};
        await quotation.save({session});
        await audit(r,"quotation.convert","quotation",quotation.id,old,quotation.data,session);
        await audit(r,"order.fromQuotation","order",order.id,null,data,session);
        return;
      }
      if (b.kind === "customer") {
        const data = z
          .object({
            name: text,
            contact: text.toLowerCase(),
            address: text,
            limit: z.number().int().nonnegative().max(1e10),
            enforceCredit: z.boolean().default(false),
          })
          .parse(b);
        const key = createHash("sha256").update(data.contact).digest("hex");
        const existing = await Entry.findOne({
          ...scope,
          kind: "customer",
          key,
        }).session(session);
        ensure(
          existing
            ? existing.updatedAt.toISOString() === b.version
            : !b.version,
          "Customer already exists or changed. Refresh first.",
          409,
        );
        return write("customer", key, { ...data, creditRevision: existing?.data.creditRevision || 0 });
      }
      if (b.kind === "supplier") {
        const data = z
          .object({ code: text, name: text, contact: text })
          .parse(b);
        return write("supplier", data.code, data);
      }
      if (b.kind === "settings") {
        gate(r, ["super_admin"]);
        const data = z
          .object({
            company: text,
            address: text,
            terms: text,
            gstin: z.string().max(15),
            logo: image,
            emailOtpEnabled: z.boolean(),
          })
          .parse(b);
        ensure(!data.emailOtpEnabled || mailReady(), "Configure SMTP first");
        await Staff.updateMany(
          { ...scope, _id: { $ne: r.actor.id } },
          { $unset: { sessionHash: 1, mailHash: 1 } },
          { session },
        );
        return write("settings", "store", data);
      }
      if (b.kind === "purchase") {
        const data = z
          .object({
            supplier: text,
            sku: text,
            pieces: z.number().int().positive().max(100000),
            cost: z.number().int().nonnegative().max(100000000),
          })
          .parse(b);
        ensure(
          await Entry.exists({
            ...scope,
            kind: "supplier",
            key: data.supplier,
          }).session(session),
          "Unknown supplier",
        );
        ensure(
          await Product.exists({
            ...scope,
            sku: data.sku,
            archived: false,
          }).session(session),
          "Unknown product",
        );
        const key = z.uuid().parse(b.reference);
        ensure(
          !(await Entry.exists({ ...scope, kind: "purchase", key }).session(
            session,
          )),
          "Already saved",
          409,
        );
        return write("purchase", key, { ...data, status: "Ordered" });
      }
      const item = await Entry.findOne({
        ...scope,
        _id: oid.parse(b.id),
        kind: { $in: ["purchase", "order"] },
      }).session(session);
      ensure(item, "Record missing");
      const old = item.data,
        data = { ...old };
      ensure(
        r.body.version === item.updatedAt.toISOString(),
        "Record changed. Refresh first.",
        409,
      );
      if (item.kind === "purchase" && b.payment !== undefined) {
        ensure(old.status === "Received", "Receive stock first");
        const amount = z.number().int().positive().parse(b.payment);
        const reference = text.parse(b.reference);
        ensure(
          !old.payments?.some((p) => p.reference === reference),
          "Reference already recorded",
          409,
        );
        data.paid = (old.paid || 0) + amount;
        ensure(data.paid <= old.cost * old.pieces, "Exceeds supplier balance");
        data.payments = [
          ...(old.payments || []),
          { amount, reference, date: new Date(), actor: r.actor.id },
        ];
      } else if (item.kind === "purchase") {
        ensure(
          old.status === "Ordered" && b.status === "Received",
          "Already received",
        );
        const p = await Product.findOne({
          ...scope,
          sku: old.sku,
          archived: false,
        }).session(session);
        ensure(p, "Missing product");
        await move(r, p, old.pieces, "Receipt", item.id, session);
        data.status = "Received";
      } else if (b.returnUnits !== undefined || b.status === "Returned") {
        Object.assign(data, creditNote(old, b));
        const note = data.notes.at(-1);
        for (const part of note.items) {
          const product = await Product.findOne({
            ...scope,
            sku: part.sku,
          }).session(session);
          ensure(product, "Missing product");
          if (product.archived) {
            product.archived = false;
            await audit(
              r,
              "product.restore",
              "product",
              product.id,
              { archived: true },
              { archived: false },
              session,
            );
          }
          await move(
            r,
            product,
            part.units,
            "Return",
            note.number,
            session,
            old.lines.find((l) => l.sku === part.sku).picks,
            part.offset,
          );
        }
      } else if (b.shipment !== undefined) {
        ensure(
          ["Confirmed", "Shipped"].includes(old.status),
          "Confirm order before dispatch",
        );
        if (old.status === "Confirmed") await enforceDispatch({ Entry, scope, order: old, id: item._id, session });
        data.shipment = z
          .object({ carrier: text, tracking: text })
          .parse(b.shipment);
        ensure(!(await Entry.exists({...scope,kind:"order",_id:{$ne:item._id},"data.shipment.carrier":data.shipment.carrier,"data.shipment.tracking":data.shipment.tracking}).session(session)), "Tracking number already assigned to an order",409);
        if (old.shipment?.carrier === data.shipment.carrier && old.shipment?.tracking === data.shipment.tracking) data.shipment = old.shipment;
        data.status = "Shipped";
      } else if (b.refundReference !== undefined) {
        gate(r);
        ensure(!activeRefund(old),"Reconcile pending gateway refund first",409);
        ensure(old.refund > 0, "No outstanding refund");
        data.refunded = (old.refunded || 0) + old.refund;
        data.refund = 0;
        data.refundReference = text.parse(b.refundReference);
        ensure(!old.refunds?.some(x=>x.reference===data.refundReference), "Refund reference already recorded",409);
        data.refunds = [...(old.refunds||[]),{reference:data.refundReference,amount:old.refund,date:new Date(),actor:r.actor.id}];
      } else if (b.payment !== undefined) {
        ensure(!old.gatewayOrder, "Online payment already started", 409);
        ensure(!["Cancelled", "Returned"].includes(old.status), "Order closed");
        const amount = z.number().int().positive().parse(b.payment);
        const reference = text.parse(b.reference);
        ensure(!old.payments?.some(x=>x.reference===reference),"Payment reference already recorded",409);
        data.paid += amount;
        data.payments = [...(old.payments||[]),{reference,amount,date:new Date(),actor:r.actor.id}];
        ensure(
          data.paid <= data.total - (data.credited || 0),
          "Exceeds balance",
        );
      } else {
        const allowed = {
          Pending: ["Confirmed", "Cancelled"],
          Confirmed: ["Cancelled"],
          Shipped: ["Delivered"],
        };
        ensure(allowed[old.status]?.includes(b.status), "Invalid transition");
        data.status = b.status;
        if (data.status === "Cancelled") {
          for (const l of old.lines) {
            const p = await Product.findOne({ ...scope, sku: l.sku }).session(
              session,
            );
            ensure(p, "Missing product");
            if (p.archived) {
              p.archived = false;
              await audit(
                r,
                "product.restore",
                "product",
                p.id,
                { archived: true },
                { archived: false },
                session,
              );
            }
            await move(r, p, l.units, data.status, item.id, session, l.picks);
          }
          data.refund = old.paid;
        }
      }
      item.data = data;
      await item.save({ session });
      await audit(
        r,
        item.kind + ".update",
        item.kind,
        item.id,
        old,
        data,
        session,
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/staff/reset", async (r,res) => {
    gate(r, ["super_admin"]);
    const { id, password } = z.object({ id: oid, password: z.string().min(14).max(128) }).parse(r.body);
    await tx(async session => {
      const actor = await Staff.findOne({ ...scope, _id: id, role: { $ne: "super_admin" } }).session(session);
      ensure(actor && actor.email !== owner(), "Protected account", 403);
      const old = actor.toObject();
      await replaceCredentials(actor,password,session);
      await audit(r,"staff.credentials.reset","staff",actor.id,old,actor.toObject(),session);
    });
    res.json({ok:true});
  });
  app.post("/api/staff", async (r, res) => {
    gate(r, ["super_admin"]);
    const b = r.body,
      role = z.enum(["tenant_admin", "manager", "employee"]).parse(b.role);
    await tx(async (session) => {
      const actor = b.id
        ? await Staff.findOne({
            ...scope,
            _id: oid.parse(b.id),
            role: { $ne: "super_admin" },
          }).session(session)
        : await provision(tenantId, { ...b, role });
      ensure(actor && actor.email !== owner(), "Protected account");
      const old = b.id ? actor.toObject() : null;
      actor.role = role;
      actor.active = z.boolean().parse(b.active);
      actor.sessionHash = undefined;
      await actor.save({ session });
      await audit(
        r,
        "staff.save",
        "staff",
        actor.id,
        old,
        actor.toObject(),
        session,
      );
    });
    res.json({ ok: true });
  });
  app.use((err, r, res, next) => {
    if (process.env.TEST_REPLICA_URI && process.env.NODE_ENV !== "production") console.error("Integration route", r.path, err.name, err.message);
    const status =
      err.code === 11000
        ? 409
        : err instanceof z.ZodError || err.name === "ValidationError"
          ? 400
          : err.status || 500;
    const message =
      err.code === 11000
        ? "Duplicate record"
        : err instanceof z.ZodError
          ? "Check " + err.issues[0].path.join(".")
          : status >= 500
            ? "Request failed"
            : err.message;
    audit(
      r,
      r.route?.path || "request",
      "auth",
      "",
      null,
      null,
      null,
      [401, 403].includes(status) ? "denied" : "failure",
    ).catch(() => console.error("Audit unavailable", r.rid));
    res.status(status).json({ error: message });
  });
  return app;
}
