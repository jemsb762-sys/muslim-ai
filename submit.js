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

    const transactionId = String(req.body?.transactionId || "")
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9]{8,20}$/.test(transactionId)) {
      return res.status(400).json({
        success: false,
        message: "የግብይት ቁጥሩ ትክክል አይደለም። (Invalid transaction number)"
      });
    }

    // The same transaction number can only be registered once
    const orderId = "TB_" + transactionId;
    const result = await db.ref("paymentOrders/" + orderId).transaction((order) => {
      if (order) return; // already exists
      return {
        userId: uid,
        transactionId,
        status: "PENDING",
        amount: 20,
        currency: "ETB",
        createdAt: Date.now()
      };
    });

    if (!result.committed && result.snapshot.val()?.userId !== uid) {
      return res.status(409).json({
        success: false,
        message: "ይህ የግብይት ቁጥር ቀድሞ ጥቅም ላይ ውሏል። (Already used)"
      });
    }

    return res.status(200).json({ success: true, orderId });
  } catch (error) {
    console.error("Submit payment error:", error);
    return res.status(500).json({ success: false, message: "Could not submit payment" });
  }
}
