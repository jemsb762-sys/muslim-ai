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
  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }
  try {
    // Firebase Authentication
    const authHeader = req.headers.authorization || "";
    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }
    const idToken = authHeader.substring(7);

    // Firebase must be initialized before getAuth()
    const db = initFirebase();
    const decodedToken = await getAuth().verifyIdToken(idToken);
    const uid = decodedToken.uid;

    // Order ID
    const orderId = String(req.query.orderId || "").trim();
    if (!orderId || orderId.length > 200 || /[.#$\[\]\/]/.test(orderId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid orderId"
      });
    }

    // Read payment order
    const orderSnapshot = await db
      .ref("paymentOrders/" + orderId)
      .once("value");
    if (!orderSnapshot.exists()) {
      return res.status(404).json({
        success: false,
        message: "Payment order not found"
      });
    }
    const order = orderSnapshot.val();

    // Ensure this order belongs to the signed-in user
    if (order.userId !== uid) {
      return res.status(403).json({
        success: false,
        message: "Access denied"
      });
    }

    // Read user's current credits
    const userSnapshot = await db
      .ref("users/" + uid)
      .once("value");
    const user = userSnapshot.val() || {};

    return res.status(200).json({
      success: true,
      orderId,
      status: order.status || "PENDING",
      amount: order.amount || 20,
      currency: order.currency || "ETB",
      creditsAdded: order.creditsAdded || 0,
      freeUsed: user.freeUsed || 0,
      paidCredits: user.paidCredits || 0,
      message:
        order.status === "APPROVED"
          ? "Payment approved successfully"
          : order.status === "REJECTED"
          ? "Payment rejected"
          : "Payment is still pending"
    });
  } catch (error) {
    console.error("Payment status error:", error);
    return res.status(500).json({
      success: false,
      message: "Could not check payment status"
    });
  }
}
