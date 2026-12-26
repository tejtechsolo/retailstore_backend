import {gatewayRefunds} from "./refunds.js";
import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { z } from "zod";
import { ensure } from "../domain.js";
const config = () => process.env;
export const enabled = () =>
  Boolean(
    config().RAZORPAY_KEY_ID &&
    config().RAZORPAY_KEY_SECRET &&
    config().RAZORPAY_WEBHOOK_SECRET,
  );
export function checkSignature(body, signature, secret) {
  ensure(
    (Buffer.isBuffer(body) || typeof body === "string") &&
      typeof signature === "string" &&
      /^[a-f0-9]{64}$/.test(signature) &&
      timingSafeEqual(
        createHmac("sha256", secret).update(body).digest(),
        Buffer.from(signature, "hex"),
      ),
    "Invalid payment signature",
    403,
  );
}
async function gateway(path, payload, extra = {}) {
  const env = config();
  const response = await fetch("https://api.razorpay.com/v1/" + path, {
    method: payload ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json", ...extra,
      Authorization:
        "Basic " +
        Buffer.from(
          env.RAZORPAY_KEY_ID + ":" + env.RAZORPAY_KEY_SECRET,
        ).toString("base64"),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  ensure(response.ok, "Payment service unavailable", 502);
  return response.json();
}
export function credit(data, payment) {
  ensure(
    data.gatewayOrder &&
      payment.order_id === data.gatewayOrder &&
      payment.amount === data.gatewayAmount &&
      payment.currency === "INR" &&
      payment.status === "captured" &&
      payment.captured === true &&
      /^pay_[A-Za-z0-9]+$/.test(payment.id),
    "Captured payment does not match this invoice",
    409,
  );
  if (data.paymentId === payment.id) return data;
  ensure(
    !data.paymentId && data.paid + payment.amount === data.total,
    "Review payment manually",
    409,
  );
  const closed = ["Cancelled", "Returned"].includes(data.status);
  return {
    ...data,
    paid: data.total,
    paymentId: payment.id,
    refund: closed ? data.total - (data.refunded || 0) : data.refund,
  };
}
export function payments(app, { scope, Entry, tx, audit, checkout, gate }) {
  const lookup = (key) => ({
    ...scope,
    kind: "order",
    key: createHash("sha256").update(z.uuid().parse(key)).digest("hex"),
  });
  const ready = () => ensure(enabled(), "Online payment unavailable", 503);
  const settleRefund = gatewayRefunds(app,{scope,Entry,tx,audit,gate,gateway,ready});
  async function settle(r, payment) {
    return tx(async (session) => {
      const order = await Entry.findOne({
        ...scope,
        kind: "order",
        "data.gatewayOrder": z
          .string()
          .regex(/^order_[A-Za-z0-9]+$/)
          .parse(payment.order_id),
      }).session(session);
      ensure(order, "Unknown payment order", 404);
      const before = order.data,
        after = credit(before, payment);
      if (before !== after) {
        order.data = after;
        await order.save({ session });
        await audit(
          r,
          "payment.captured",
          "order",
          order.id,
          before,
          after,
          session,
        );
      }
      return { paid: after.paid, status: after.status };
    });
  }
  app.post("/api/pay/start", checkout, async (r, res) => {
    ready();
    const filter = lookup(r.body.key),
      order = await Entry.findOne(filter);
    ensure(
      order &&
        !order.data.notes?.length &&
        order.data.total > order.data.paid &&
        !["Cancelled", "Returned"].includes(order.data.status),
      "Order unavailable",
      409,
    );
    let data = order.data;
    if (!data.gatewayOrder) {
      const amount = data.total - data.paid;
      const remote = await gateway("orders", {
        amount,
        currency: "INR",
        receipt: order.id,
      });
      ensure(
        remote.amount === amount &&
          remote.currency === "INR" &&
          /^order_[A-Za-z0-9]+$/.test(remote.id),
        "Provider rejected payment",
        502,
      );
      data = await tx(async (session) => {
        const locked = await Entry.findOne({
          ...filter,
          updatedAt: order.updatedAt,
          "data.gatewayOrder": { $exists: false },
        }).session(session);
        ensure(locked, "Order changed. Refresh tracking.", 409);
        const before = locked.data;
        locked.data = {
          ...before,
          gatewayOrder: remote.id,
          gatewayAmount: amount,
        };
        await locked.save({ session });
        await audit(
          r,
          "payment.started",
          "order",
          locked.id,
          before,
          locked.data,
          session,
        );
        return locked.data;
      });
    }
    res.json({
      key: config().RAZORPAY_KEY_ID,
      order_id: data.gatewayOrder,
      amount: data.gatewayAmount,
      currency: "INR",
    });
  });
  app.post("/api/pay/verify", checkout, async (r, res) => {
    ready();
    const order = await Entry.findOne(lookup(r.body.key)),
      id = z
        .string()
        .regex(/^pay_[a-zA-Z0-9]+$/)
        .parse(r.body.razorpay_payment_id);
    ensure(order?.data.gatewayOrder, "Unknown order");
    checkSignature(
      order.data.gatewayOrder + "|" + id,
      r.body.razorpay_signature,
      config().RAZORPAY_KEY_SECRET,
    );
    const payment = await gateway("payments/" + id);
    ensure(
      payment.id === id && payment.order_id === order.data.gatewayOrder,
      "Mismatched payment",
    );
    res.json(await settle(r, payment));
  });
  app.post("/api/pay/webhook", async (r, res) => {
    ready();
    checkSignature(
      r.rawBody,
      r.get("x-razorpay-signature"),
      config().RAZORPAY_WEBHOOK_SECRET,
    );
    if (r.body.event === "payment.captured")
      await settle(r, r.body.payload.payment.entity);
    if (["refund.created","refund.processed","refund.failed"].includes(r.body.event)) {
      const refund = r.body.payload?.refund?.entity;
      // Only operations carrying our UUID receipt are eligible.
      if (refund && z.uuid().safeParse(refund.receipt).success) await settleRefund(r, refund);
    }
    res.json({ ok: true });
  });
}
