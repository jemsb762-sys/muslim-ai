import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";
import crypto from "node:crypto";

function initFirebase() {
  if (!getApps().length) {
    initializeApp({
      credential: cert(
        JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
      ),
      databaseURL: process.env.FIREBASE_DATABASE_URL
    });
  }
  return getDatabase();
}

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function validSignature(rawBody, signature) {
  const expected = "sha256=" + crypto
    .createHmac("sha256", process.env.PAYO_API_KEY)
    .update(rawBody)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request) {
  try {
    const rawBody = await request.text();
    if (!validSignature(rawBody, request.headers.get("x-pygate-signature"))) {
      return reply(401, { success: false, message: "Invalid signature" });
    }

    const payload = JSON.parse(rawBody);
    const orderId = String(payload.orderId || "");
    const status = String(payload.status || "").toUpperCase();
    if (!orderId || /[.#$\[\]\/]/.test(orderId)) {
      return reply(400, { success: false, message: "Invalid orderId" });
    }

    const db = initFirebase();
    const orderRef = db.ref("paymentOrders/" + orderId);
    const order = (await orderRef.once("value")).val();
    if (!order) {
      return reply(404, { success: false, message: "Order not found" });
    }

    if (status === "REJECTED") {
      if (order.status !== "APPROVED") {
        await orderRef.update({ status: "REJECTED", updatedAt: Date.now() });
      }
      return reply(200, { success: true });
    }
    if (status !== "APPROVED") {
      return reply(200, { success: true });
    }
    if (Number(payload.amount) < Number(order.amount)) {
      return reply(400, { success: false, message: "Wrong amount" });
    }

    // Atomic: the same order can never add credits twice
    await db.ref("users/" + order.userId).transaction((user) => {
      user = user || {};
      user.processedOrders = user.processedOrders || {};
      if (user.processedOrders[orderId]) return user;
      user.processedOrders[orderId] = true;
      user.paidCredits = (Number(user.paidCredits) || 0) + 10;
      return user;
    });

    await orderRef.update({
      status: "APPROVED",
      creditsAdded: 10,
      updatedAt: Date.now()
    });
    return reply(200, { success: true });
  } catch (error) {
    console.error("Callback error:", error);
    return reply(500, { success: false });
  }
}
