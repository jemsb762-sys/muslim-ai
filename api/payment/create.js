import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";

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

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }
  try {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }
    const db = initFirebase();
    const { uid } = await getAuth().verifyIdToken(header.substring(7));

    const response = await fetch("https://checkout.payment.et/api/v1/orders", {
      method: "POST",
      headers: {
        "x-api-key": process.env.PAYO_API_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount: 20,
        description: "Jemal Muslim AI - 10 questions",
        expiresInSeconds: 1800,
        items: [{ name: "10 AI Questions", qty: 1, price: 20 }],
        metadata: { userId: uid }
      })
    });

    const text = await response.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}

    if (!response.ok || !data.orderId || !data.paymentUrl) {
      console.error("Payo error:", response.status, text.slice(0, 300));
      return res.status(502).json({
        success: false,
        message: "Payo order failed (" + response.status + "): " +
          text.replace(/\s+/g, " ").slice(0, 200)
      });
    }

    await db.ref("paymentOrders/" + data.orderId).set({
      userId: uid,
      status: "PENDING",
      amount: 20,
      currency: "ETB",
      createdAt: Date.now()
    });

    return res.status(200).json({
      success: true,
      orderId: data.orderId,
      paymentUrl: data.paymentUrl
    });
  } catch (error) {
    console.error("Create payment error:", error);
    return res.status(500).json({ success: false, message: "Could not create payment" });
  }
}
