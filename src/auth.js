import { runTransaction } from "./services/transactions.js";
import {
  randomBytes,
  createHmac,
  scrypt as derive,
  timingSafeEqual,
  randomInt,
} from "node:crypto";
import { promisify } from "node:util";
import { TOTP, Secret } from "otpauth";
import qr from "qrcode";
import nodemailer from "nodemailer";
import { rateLimit } from "express-rate-limit";
import { Staff } from "./models/staff.js";
import { ensure, text } from "./domain.js";
import { z } from "zod";
const env = process.env,
  scrypt = promisify(derive);
const random = () => randomBytes(32).toString("hex");
const digest = (s) =>
  createHmac("sha256", env.AUTH_SECRET).update(s).digest("hex");
const hash = async (pass, salt) =>
  Buffer.from(await scrypt(pass, salt, 64, { N: 32768, maxmem: 67108864 }));
export const owner = () => z.email().parse(env.SUPER_ADMIN_EMAIL).toLowerCase();
export const mailReady = () => Boolean(env.SMTP_URL && env.SMTP_FROM);
export async function provision(tenantId, { name, email, password, role }) {
  const seed = random();
  return new Staff({
    tenantId,
    name: text.parse(name),
    email: z.email().parse(email).toLowerCase(),
    role,
    seed,
    passwordHash: (
      await hash(z.string().min(14).max(128).parse(password), seed)
    ).toString("hex"),
  });
}
// Reset both factors together, invalidating previously issued credentials.
export async function replaceCredentials(actor, password, session) {
  const seed = random();
  actor.seed = seed;
  actor.passwordHash = (await hash(z.string().min(14).max(128).parse(password), seed)).toString("hex");
  actor.lastStep = 0;
  actor.credentialRevision = (actor.credentialRevision || 0) + 1;
  actor.sessionHash = undefined;
  actor.expires = undefined;
  actor.mailHash = undefined;
  actor.mailUntil = undefined;
  await actor.save({ session });
}
export function auth(app, tenantId, settings, audit) {
  const scope = { tenantId, active: true };
  app.use(async (req, res, next) => {
    const token = req.cookies.sn;
    if (token)
      req.actor = await Staff.findOne({
        ...scope,
        sessionHash: digest(token),
        expires: { $gt: new Date() },
      });
    if (req.actor?.role === "super_admin" && req.actor.email !== owner())
      req.actor = null;
    next();
  });
  app.post(
    "/api/login",
    rateLimit({ windowMs: 300000, limit: 15 }),
    async (req, res) => {
      const { email, password, name, code, mailCode } = req.body;
      const u = await Staff.findOne({
        ...scope,
        email: z.email().parse(email).toLowerCase(),
      }).select("+passwordHash +seed +mailHash");
      const actual = await hash(
        z.string().max(128).parse(password),
        u?.seed || "absent",
      );
      ensure(
        u &&
          timingSafeEqual(actual, Buffer.from(u.passwordHash, "hex")) &&
          (u.role !== "super_admin" || u.email === owner()),
        "Sign-in failed",
        401,
      );
      req.actor = u;
      ensure(
        u.name.toLowerCase() === text.parse(name).toLowerCase(),
        "Check your registered name",
      );
      const requireEmail = (await settings()).emailOtpEnabled;
      if (requireEmail) {
        if (!mailCode) {
          ensure(mailReady(), "Email unavailable", 503);
          const pin = String(randomInt(100000, 1000000));
          const challenge = await Staff.updateOne(
            { _id: u.id, tenantId, active: true, seed: u.seed },
            {
              mailHash: digest(u.id + pin),
              mailUntil: new Date(Date.now() + 300000),
            },
          );
          ensure(challenge.modifiedCount, "Credentials changed. Sign in again.", 401);
          await nodemailer.createTransport(env.SMTP_URL).sendMail({
            from: env.SMTP_FROM,
            to: u.email,
            subject: "Stock & Snack verification",
            text: "Verification code " + pin,
          });
          return res.json({ mail: true });
        }
        ensure(
          u.mailUntil > new Date() && u.mailHash === digest(u.id + mailCode),
          "Invalid email code",
          401,
        );
      }
      const otp = new TOTP({
        issuer: "Stock & Snack",
        label: u.email,
        secret: Secret.fromHex(digest("otp:" + u.seed).slice(0, 40)),
      });
      if (!code)
        return res.json(
          u.lastStep
            ? { verify: true }
            : {
                qr: await qr.toDataURL(otp.toString()),
                key: otp.secret.base32,
              },
        );
      const time = Date.now(),
        delta = otp.validate({
          token: z
            .string()
            .regex(/^\d{6}$/)
            .parse(code),
          timestamp: time,
          window: 1,
        });
      ensure(delta !== null, "Invalid code", 401);
      const token = random(),
        step = Math.floor(time / 30000) + delta;
      await runTransaction(Staff.db, async (session) => {
        const updated = await Staff.updateOne(
          {
            ...scope,
            _id: u.id,
            lastStep: { $lt: step },
            role: u.role,
            seed: u.seed,
            ...(requireEmail
              ? { mailHash: u.mailHash, mailUntil: { $gt: new Date() } }
              : {}),
          },
          {
            $set: {
              lastStep: step,
              sessionHash: digest(token),
              expires: new Date(time + 1800000),
            },
            $unset: { mailHash: 1, mailUntil: 1 },
          },
          { session },
        );
        ensure(updated.modifiedCount, "Expired or previously used code", 401);
        await audit(req, "login", "auth", u.id, null, null, session);
      });
      res
        .cookie("sn", token, {
          httpOnly: true,
          sameSite: "strict",
          secure: env.NODE_ENV === "production",
          maxAge: 1800000,
        })
        .json({ ok: true });
    },
  );
  app.post("/api/logout", async (req, res) => {
    if (req.actor) {
      await Staff.updateOne(
        { ...scope, _id: req.actor.id },
        { $unset: { sessionHash: 1 } },
      );
      await audit(req, "logout", "auth", req.actor.id);
    }
    res.clearCookie("sn").json({});
  });
}
