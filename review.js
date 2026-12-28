import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import crypto from "node:crypto";

function initFirebase() {
  if (!getApps().length) {
    initializeApp({
      credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)),
      databaseURL: process.env.FIREBASE_DATABASE_URL
    });
  }
  return getDatabase();
}

function isAdmin(key) {
  const real = process.env.ADMIN_KEY || "";
  const a = Buffer.from(String(key || ""));
  const b = Buffer.from(real);
  return real.length >= 16 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!isAdmin(req.headers["x-admin-key"])) {
    return res.status(401).json({ success: false, message: "Wrong admin key" });
  }
  try {
    const db = initFirebase();

    if (req.method === "GET") {
      const snap = await db.ref("paymentOrders")
        .orderByChild("status").equalTo("PENDING").once("value");
      const orders = Object.entries(snap.val() || {})
        .map(([id, o]) => ({ id, createdAt: o.createdAt }));
      return res.status(200).json({ success: true, orders });
    }

    if (req.method === "POST") {
      const orderId = String(req.body?.orderId || "");
      const action = req.body?.action;
      if (!/^[A-Z0-9]{8,20}$/.test(orderId) || !["approve", "reject"].includes(action)) {
        return res.status(400).json({ success: false, message: "Bad request" });
      }
      const ref = db.ref("paymentOrders/" + orderId);
      const order = (await ref.once("value")).val();
      if (!order || order.status !== "PENDING") {
        return res.status(409).json({ success: false, message: "Order is not pending" });
      }
      if (action === "reject") {
        await ref.update({ status: "REJECTED", updatedAt: Date.now() });
      } else {
        // The same order can never add credits twice
        await db.ref("users/" + order.userId).transaction((user) => {
          user = user || {};
          user.processedOrders = user.processedOrders || {};
          if (user.processedOrders[orderId]) return user;
          user.processedOrders[orderId] = true;
          user.paidCredits = (Number(user.paidCredits) || 0) + 10;
          return user;
        });
        await ref.update({ status: "APPROVED", creditsAdded: 10, updatedAt: Date.now() });
      }
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ success: false, message: "Method not allowed" });
  } catch (error) {
    console.error("Review error:", error);
    return res.status(500).json({ success: false, message: "Server error" });
  }
}
