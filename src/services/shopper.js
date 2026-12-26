import { createHmac, randomBytes, randomInt } from "node:crypto";
import nodemailer from "nodemailer";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { ensure } from "../domain.js";
import { Product } from "../models/product.js";
import { mailReady } from "../auth.js";
const hash = (s) =>
  createHmac("sha256", process.env.AUTH_SECRET)
    .update("buyer:" + s)
    .digest("hex");
const options = {
  httpOnly: true,
  sameSite: "strict",
  secure: process.env.NODE_ENV === "production",
  path: "/api",
};
export function shoppers(app, { Entry, scope, tx, audit }) {
  const limit = rateLimit({ windowMs: 300000, limit: 12 });
  const find = async (r) =>
    r.cookies.buyer
      ? Entry.findOne({
          ...scope,
          kind: "buyer",
          "data.token": hash(r.cookies.buyer),
          "data.expires": { $gt: new Date() },
        })
      : null;
  app.post("/api/customer/code", limit, async (r, res) => {
    ensure(mailReady(), "Customer email unavailable", 503);
    const email = z.email().parse(r.body.email).toLowerCase(),
      key = hash(email),
      pin = String(randomInt(100000, 1000000));
    const filter = { ...scope, kind: "buyer", key };
    const before = await Entry.findOne(filter);
    ensure(
      !before?.data.sent || Date.now() - before.data.sent > 60000,
      "Wait a minute before requesting another code",
      429,
    );
    await Entry.updateOne(
      {
        ...filter,
        ...(before
          ? { updatedAt: before.updatedAt }
          : { updatedAt: { $exists: false } }),
      },
      {
        $set: {
          "data.email": email,
          "data.sent": Date.now(),
          "data.challenge": hash(key + pin),
        },
      },
      { upsert: !before },
    ).then((result) =>
      ensure(
        result.modifiedCount || result.upsertedCount,
        "Code request in progress",
        409,
      ),
    );
    await nodemailer
      .createTransport(process.env.SMTP_URL)
      .sendMail({
        from: process.env.SMTP_FROM,
        to: email,
        subject: "Stock & Snack customer sign-in",
        text: "Your customer code is " + pin + ". It expires in five minutes.",
      });
    await audit(r, "buyer.challenge", "auth", key);
    res.json({ ok: true });
  });
  app.post("/api/customer/verify", limit, async (r, res) => {
    const key = hash(z.email().parse(r.body.email).toLowerCase()),
      pin = z
        .string()
        .regex(/^\d{6}$/)
        .parse(r.body.code),
      token = randomBytes(32).toString("hex");
    await tx(async (session) => {
      const customer = await Entry.findOneAndUpdate(
        {
          ...scope,
          kind: "buyer",
          key,
          "data.sent": { $gt: Date.now() - 300000 },
          "data.challenge": hash(key + pin),
        },
        {
          $set: {
            "data.token": hash(token),
            "data.expires": new Date(Date.now() + 3600000),
          },
          $unset: { "data.challenge": 1 },
        },
        { session },
      );
      ensure(customer, "Incorrect or expired code", 401);
      await audit(r, "buyer.login", "auth", key, null, null, session);
    });
    res
      .cookie("buyer", token, { ...options, maxAge: 3600000 })
      .json({ ok: true });
  });
  app.get("/api/customer", async (r, res) => {
    const buyer = await find(r);
    if (!buyer) return res.json({ signedIn: false });
    const orders = await Entry.find({
      ...scope,
      kind: "order",
      "data.buyer": buyer.key,
    })
      .sort({ _id: -1 })
      .limit(100);
    res.json({
      signedIn: true,
      email: buyer.data.email,
      wishlist:buyer.data.wishlist||[],
      orders: orders.map(({ data: d }) => ({
        number: d.number,
        status: d.status,
        total: d.total - (d.credited || 0),
        date: d.date,
        shipment: d.shipment,
        refund: d.refund,
      })),
    });
  });
  app.post("/api/customer/wishlist",async(r,res)=>{
    const buyer=await find(r);
    ensure(buyer,"Customer sign in required",401);
    const {sku,saved}=z.object({sku:z.string().trim().min(1).max(80).toUpperCase(),saved:z.boolean()}).parse(r.body);
    const wishlist=await tx(async session=>{
      if(saved)ensure(await Product.exists({...scope,sku,archived:false}).session(session),"Product unavailable",409);
      const current=await Entry.findOne({...scope,_id:buyer._id,kind:"buyer","data.token":hash(r.cookies.buyer),"data.expires":{$gt:new Date()}}).session(session);
      ensure(current,"Customer sign in required",401);
      const before=current.data.wishlist||[];
      const next=saved?[...new Set([...before,sku])]:before.filter(x=>x!==sku);
      ensure(next.length<=500,"Wishlist limit reached",409);
      current.data={...current.data,wishlist:next};
      await current.save({session});
      await audit(r,"buyer.wishlist","wishlist",buyer.key,{items:before},{items:next},session);
      return next;
    });
    res.json({wishlist});
  });
  app.post("/api/customer/logout", async (r, res) => {
    const buyer = await find(r);
    if (buyer)
      await tx(async (session) => {
        await Entry.updateOne(
          { ...scope, _id: buyer._id, "data.token": hash(r.cookies.buyer) },
          { $unset: { "data.token": 1, "data.expires": 1 } },
          { session },
        );
        await audit(r, "buyer.logout", "auth", buyer.key, null, null, session);
      });
    res.clearCookie("buyer", options).json({ ok: true });
  });
  return find;
}
