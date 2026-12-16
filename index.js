import "dotenv/config";
import express from "express";
import cors from "cors";
import multer from "multer";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth.js";
import { getDb, initIndexes } from "./db.js";
import { requireAuth, requireRole, getSessionUser } from "./authMiddleware.js";

const app = express();
const PORT = process.env.PORT || 8000;
const CLIENT_URL = (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim();
const PRICE_ID = process.env.STRIPE_PRICE_ID || "price_1UnG8cCPrWhPJKjEZXwKK1u3";
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;

// Vercel rewrites (vercel.json) send every request to /index.js, so the
// original path arrives as /index.js/<original-path>. Strip that prefix
// before routing, otherwise Express sees only "/index.js" and 404s.
const stripPrefix = (url) => {
  if (!url) return url;
  for (const prefix of ["/index.js", "/api/index.js"]) {
    if (url === prefix || url.startsWith(prefix + "/") || url.startsWith(prefix + "?")) {
      const rest = url.slice(prefix.length) || "/";
      return rest.startsWith("/") ? rest : "/" + rest;
    }
  }
  return url;
};
app.use((req, _res, next) => {
  req.url = stripPrefix(req.url);
  // Better Auth's node adapter builds its route from originalUrl + baseUrl,
  // so the prefix must be stripped there too or auth routes 404 on Vercel.
  req.originalUrl = stripPrefix(req.originalUrl);
  next();
});
app.use(cors({ origin: process.env.CLIENT_URL?.split(",").map((s) => s.trim()) || [CLIENT_URL], credentials: true }));
app.use("/api/auth", toNodeHandler(auth)); // before JSON parser
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const fail = (res, s, m) => res.status(s).json({ success: false, message: m });
const ok = (res, d = {}, s = 200) => res.status(s).json({ success: true, ...d });
const oid = (id) => { try { return new ObjectId(id); } catch { return null; } };
async function findProduct(id) { const db = await getDb(); return db.collection("products").findOne({ _id: oid(id) || id }); }
async function findUserDoc(user) {
  const db = await getDb();
  return (await db.collection("user").findOne({ _id: oid(user.id) })) || (await db.collection("user").findOne({ _id: user.id })) || (await db.collection("user").findOne({ email: user.email }));
}
const paginate = async (collection, filter, req, sort = { createdAt: -1 }) => {
  const page = Math.max(1, parseInt(req.query.page || "1"));
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || "20")));
  const [items, total] = await Promise.all([
    collection.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).toArray(),
    collection.countDocuments(filter),
  ]);
  return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
};
const pubUser = (u) => ({ id: String(u._id), name: u.name, email: u.email, image: u.image || null, role: u.role || "user", premium: Boolean(u.premium), createdAt: u.createdAt });

app.get("/", (_q, r) => ok(r, { message: "Pizza Ordering Platform API running" }));
app.get("/api/me", requireAuth, (req, res) => ok(res, { user: req.user }));
app.patch("/api/me/profile", requireAuth, async (req, res, next) => {
  try {
    const doc = await findUserDoc(req.user); if (!doc) return fail(res, 404, "User not found");
    const patch = {};
    if (typeof req.body.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim();
    if (typeof req.body.image === "string") patch.image = req.body.image;
    const db = await getDb();
    await db.collection("user").updateOne({ _id: doc._id }, { $set: patch });
    ok(res, { user: { ...req.user, ...patch } });
  } catch (e) { next(e); }
});

// ImgBB (server-side key; public endpoint so signup can upload before account exists)
const upload = multer({
  storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_q, f, cb) => ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(f.mimetype) ? cb(null, true) : cb(new Error("Only JPEG, PNG, WebP or GIF images are allowed")),
});
app.post("/api/upload/image", upload.single("image"), async (req, res) => {
  try {
    if (!process.env.IMGBB_API_KEY) return fail(res, 500, "Image upload is not configured");
    if (!req.file) return fail(res, 400, "No image file provided");
    const form = new FormData();
    form.append("image", new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname || "image");
    const r = await fetch(`https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`, { method: "POST", body: form });
    const data = await r.json();
    if (!r.ok || !data?.data?.url) return fail(res, 502, data?.error?.message || "ImgBB upload failed");
    ok(res, { url: data.data.url, displayUrl: data.data.display_url }, 201);
  } catch (e) { fail(res, 400, e.message); }
});

// Products — category is always Pizza
const validProduct = (b) => (!String(b.name || "").trim() || !String(b.description || "").trim() || !(Number(b.price) > 0))
  ? "Name, description and a positive price are required" : null;
app.get("/api/products/public", async (req, res, next) => {
  try {
    const db = await getDb(); const f = { status: "approved", category: "Pizza" };
    if (req.query.search) f.name = { $regex: String(req.query.search), $options: "i" };
    const min = Number(req.query.minPrice), max = Number(req.query.maxPrice);
    if (min > 0 || max > 0) { f.price = {}; if (min > 0) f.price.$gte = min; if (max > 0) f.price.$lte = max; }
    const sort = req.query.sort === "price-asc" ? { price: 1 } : req.query.sort === "price-desc" ? { price: -1 } : { createdAt: -1 };
    ok(res, await paginate(db.collection("products"), f, req, sort));
  } catch (e) { next(e); }
});
app.get("/api/products/mine", requireAuth, requireRole("vendor"), async (req, res, next) => {
  try { const db = await getDb(); ok(res, { items: await db.collection("products").find({ vendorId: req.user.id }).sort({ createdAt: -1 }).toArray() }); } catch (e) { next(e); }
});
app.get("/api/products/admin/all", requireAuth, requireRole("admin"), async (req, res, next) => {
  try { const db = await getDb(); const f = {}; if (req.query.status) f.status = req.query.status; if (req.query.search) f.name = { $regex: String(req.query.search), $options: "i" }; ok(res, await paginate(db.collection("products"), f, req)); } catch (e) { next(e); }
});
app.get("/api/products/admin/pending", requireAuth, requireRole("admin"), async (req, res, next) => {
  try { const db = await getDb(); ok(res, await paginate(db.collection("products"), { status: "pending" }, req)); } catch (e) { next(e); }
});
app.get("/api/products/:id", async (req, res, next) => {
  try {
    const p = await findProduct(req.params.id); if (!p) return fail(res, 404, "Product not found");
    if (p.status !== "approved") {
      const u = await getSessionUser(req).catch(() => null);
      if (!u || (u.id !== p.vendorId && u.role !== "admin")) return fail(res, 404, "Product not found");
    }
    ok(res, { product: p });
  } catch (e) { next(e); }
});
app.post("/api/products", requireAuth, requireRole("vendor"), async (req, res, next) => {
  try {
    const doc = await findUserDoc(req.user);
    if (!doc?.premium) return fail(res, 403, "Vendor Premium is required to add products");
    const err = validProduct(req.body); if (err) return fail(res, 400, err);
    const db = await getDb(); const now = new Date();
    const product = { name: String(req.body.name).trim(), description: String(req.body.description).trim(), price: Number(req.body.price), category: "Pizza", image: String(req.body.image || ""), vendorId: req.user.id, vendorName: doc.name || req.user.name, vendorEmail: doc.email || req.user.email, status: "pending", createdAt: now, updatedAt: now };
    const { insertedId } = await db.collection("products").insertOne(product);
    ok(res, { product: { ...product, _id: insertedId } }, 201);
  } catch (e) { next(e); }
});
app.patch("/api/products/:id", requireAuth, async (req, res, next) => {
  try {
    const p = await findProduct(req.params.id); if (!p) return fail(res, 404, "Product not found");
    const isOwner = req.user.role === "vendor" && p.vendorId === req.user.id;
    if (!isOwner && req.user.role !== "admin") return fail(res, 403, "You can only edit your own products");
    const err = validProduct({ ...p, ...req.body }); if (err) return fail(res, 400, err);
    const patch = { name: String(req.body.name ?? p.name).trim(), description: String(req.body.description ?? p.description).trim(), price: Number(req.body.price ?? p.price), category: "Pizza", image: req.body.image ?? p.image, updatedAt: new Date() };
    if (isOwner && p.status === "approved" && ["name", "description", "price", "image"].some((k) => req.body[k] !== undefined && String(req.body[k]) !== String(p[k]))) patch.status = "pending";
    const db = await getDb(); await db.collection("products").updateOne({ _id: p._id }, { $set: patch });
    ok(res, { product: { ...p, ...patch } });
  } catch (e) { next(e); }
});
app.delete("/api/products/:id", requireAuth, async (req, res, next) => {
  try {
    const p = await findProduct(req.params.id); if (!p) return fail(res, 404, "Product not found");
    if (!(req.user.role === "admin" || (req.user.role === "vendor" && p.vendorId === req.user.id))) return fail(res, 403, "Forbidden");
    const db = await getDb(); await db.collection("products").deleteOne({ _id: p._id });
    ok(res, { message: "Product deleted" });
  } catch (e) { next(e); }
});
const setStatus = (status) => async (req, res, next) => {
  try { const p = await findProduct(req.params.id); if (!p) return fail(res, 404, "Product not found"); const db = await getDb(); await db.collection("products").updateOne({ _id: p._id }, { $set: { status, updatedAt: new Date() } }); ok(res, { product: { ...p, status } }); } catch (e) { next(e); }
};
app.patch("/api/products/:id/approve", requireAuth, requireRole("admin"), setStatus("approved"));
app.patch("/api/products/:id/reject", requireAuth, requireRole("admin"), setStatus("rejected"));

// Orders
app.post("/api/orders", requireAuth, async (req, res, next) => {
  try {
    const qty = Math.min(50, Math.max(1, parseInt(req.body.quantity || "1")));
    const p = await findProduct(req.body.productId);
    if (!p || p.status !== "approved") return fail(res, 404, "Approved product not found");
    const db = await getDb(); const now = new Date();
    const order = { customerId: req.user.id, customerName: req.user.name, customerEmail: req.user.email, productId: String(p._id), vendorId: p.vendorId, vendorName: p.vendorName, vendorEmail: p.vendorEmail, productName: p.name, productImage: p.image, price: p.price, quantity: qty, totalAmount: p.price * qty, status: "pending", paymentNote: "Demo Payment — no real online payment taken for food orders", createdAt: now, updatedAt: now };
    const { insertedId } = await db.collection("orders").insertOne(order);
    ok(res, { order: { ...order, _id: insertedId } }, 201);
  } catch (e) { next(e); }
});
app.get("/api/orders/my", requireAuth, async (req, res, next) => { try { const db = await getDb(); ok(res, await paginate(db.collection("orders"), { customerId: req.user.id }, req)); } catch (e) { next(e); } });
app.get("/api/orders/incoming", requireAuth, requireRole("vendor"), async (req, res, next) => { try { const db = await getDb(); ok(res, await paginate(db.collection("orders"), { vendorId: req.user.id }, req)); } catch (e) { next(e); } });
app.get("/api/orders/admin/all", requireAuth, requireRole("admin"), async (req, res, next) => {
  try { const db = await getDb(); const f = {}; if (req.query.status) f.status = req.query.status; if (req.query.search) f.$or = [{ productName: { $regex: String(req.query.search), $options: "i" } }, { customerEmail: { $regex: String(req.query.search), $options: "i" } }, { vendorEmail: { $regex: String(req.query.search), $options: "i" } }]; ok(res, await paginate(db.collection("orders"), f, req)); } catch (e) { next(e); }
});
const TRANSITIONS = { pending: ["accepted", "cancelled"], accepted: ["completed", "cancelled"], cancelled: [], completed: [] };
app.patch("/api/orders/:id/status", requireAuth, async (req, res, next) => {
  try {
    const db = await getDb();
    const order = await db.collection("orders").findOne({ _id: oid(req.params.id) || req.params.id });
    if (!order) return fail(res, 404, "Order not found");
    const nextStatus = req.body.status;
    const isCustomer = order.customerId === req.user.id;
    const isVendor = req.user.role === "vendor" && order.vendorId === req.user.id;
    if (!isCustomer && !isVendor && req.user.role !== "admin") return fail(res, 403, "Forbidden");
    if (isCustomer && nextStatus !== "cancelled") return fail(res, 403, "Customers can only cancel their own orders");
    if (!TRANSITIONS[order.status]?.includes(nextStatus)) return fail(res, 409, `Cannot move order from ${order.status} to ${nextStatus}`);
    await db.collection("orders").updateOne({ _id: order._id }, { $set: { status: nextStatus, updatedAt: new Date() } });
    ok(res, { order: { ...order, status: nextStatus } });
  } catch (e) { next(e); }
});

// Stripe Premium — NO WEBHOOKS. Checkout + backend verification only.
app.post("/api/stripe/create-checkout-session", requireAuth, requireRole("vendor"), async (req, res, next) => {
  try {
    if (!stripe) return fail(res, 500, "Stripe is not configured");
    const doc = await findUserDoc(req.user);
    if (doc?.premium) return fail(res, 409, "Premium is already active");
    const session = await stripe.checkout.sessions.create({
      mode: "payment", customer_email: req.user.email, client_reference_id: req.user.id,
      metadata: { userId: req.user.id, email: req.user.email, purpose: "vendor-premium" },
      line_items: [{ price: PRICE_ID, quantity: 1 }],
      success_url: `${CLIENT_URL}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${CLIENT_URL}/dashboard/premium?cancelled=1`,
    });
    ok(res, { url: session.url, sessionId: session.id }, 201);
  } catch (e) { next(e); }
});
app.post("/api/stripe/verify-payment", requireAuth, requireRole("vendor"), async (req, res, next) => {
  try {
    if (!stripe) return fail(res, 500, "Stripe is not configured");
    const sessionId = String(req.body.sessionId || req.body.session_id || "");
    if (!sessionId) return fail(res, 400, "sessionId is required");
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.metadata?.userId !== req.user.id || session.client_reference_id !== req.user.id) return fail(res, 403, "This payment does not belong to your account");
    if (session.mode !== "payment" || session.payment_status !== "paid") return fail(res, 400, "Payment is not completed");
    const lineItems = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 10 });
    if (!lineItems.data.some((li) => li.price?.id === PRICE_ID && li.quantity === 1)) return fail(res, 400, "Payment does not match the Premium product");
    const db = await getDb(); const doc = await findUserDoc(req.user); if (!doc) return fail(res, 404, "User not found");
    const now = new Date();
    const payment = { userId: req.user.id, userEmail: req.user.email, userName: doc.name || req.user.name, stripeSessionId: sessionId, stripePaymentIntentId: session.payment_intent || null, priceId: PRICE_ID, amount: (session.amount_total ?? 0) / 100, currency: (session.currency || "usd").toUpperCase(), status: "paid", createdAt: now, verifiedAt: now };
    // $setOnInsert and $set must not touch the same paths (MongoDB conflict) —
    // keep status/verifiedAt only in $set.
    const { status: _s, verifiedAt: _v, ...insertDoc } = payment;
    await db.collection("payments").updateOne({ stripeSessionId: sessionId }, { $setOnInsert: insertDoc, $set: { verifiedAt: now, status: "paid" } }, { upsert: true });
    await db.collection("user").updateOne({ _id: doc._id }, { $set: { premium: true, stripeSessionId: sessionId, stripePaymentIntentId: payment.stripePaymentIntentId, premiumActivatedAt: now } });
    ok(res, { verified: true, premium: true, payment });
  } catch (e) { next(e); }
});
app.get("/api/stripe/payment-status", requireAuth, async (req, res, next) => {
  try { const db = await getDb(); const payments = await db.collection("payments").find({ userId: req.user.id }).sort({ createdAt: -1 }).toArray(); ok(res, { premium: req.user.premium, payments }); } catch (e) { next(e); }
});
app.get("/api/admin/payments", requireAuth, requireRole("admin"), async (req, res, next) => {
  try { const db = await getDb(); ok(res, await paginate(db.collection("payments"), {}, req)); } catch (e) { next(e); }
});

// Admin users + stats
app.get("/api/admin/users", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const db = await getDb(); const f = {};
    if (req.query.role) f.role = req.query.role;
    if (req.query.premium === "true") f.premium = true;
    if (req.query.premium === "false") f.premium = { $ne: true };
    if (req.query.search) f.$or = [{ name: { $regex: String(req.query.search), $options: "i" } }, { email: { $regex: String(req.query.search), $options: "i" } }];
    const page = await paginate(db.collection("user"), f, req);
    const items = await Promise.all(page.items.map(async (u) => ({ ...pubUser(u), productCount: await db.collection("products").countDocuments({ vendorId: String(u._id) }) })));
    ok(res, { ...page, items });
  } catch (e) { next(e); }
});
app.get("/api/dashboard/stats", requireAuth, async (req, res, next) => {
  try {
    const db = await getDb(); const r = req.user.role; let stats = {};
    const co = (f) => db.collection("orders").countDocuments(f);
    if (r === "admin") stats = { totalUsers: await db.collection("user").countDocuments({}), totalVendors: await db.collection("user").countDocuments({ role: "vendor" }), totalCustomers: await db.collection("user").countDocuments({ role: "user" }), totalPremiumVendors: await db.collection("user").countDocuments({ role: "vendor", premium: true }), totalProducts: await db.collection("products").countDocuments({}), pendingProducts: await db.collection("products").countDocuments({ status: "pending" }), totalOrders: await co({}), pendingOrders: await co({ status: "pending" }), completedOrders: await co({ status: "completed" }) };
    else if (r === "vendor") { const f = { vendorId: req.user.id }; stats = { totalProducts: await db.collection("products").countDocuments(f), approvedProducts: await db.collection("products").countDocuments({ ...f, status: "approved" }), pendingProducts: await db.collection("products").countDocuments({ ...f, status: "pending" }), rejectedProducts: await db.collection("products").countDocuments({ ...f, status: "rejected" }), totalOrders: await co(f), pendingOrders: await co({ ...f, status: "pending" }), acceptedOrders: await co({ ...f, status: "accepted" }), cancelledOrders: await co({ ...f, status: "cancelled" }), completedOrders: await co({ ...f, status: "completed" }) }; }
    else { const f = { customerId: req.user.id }; stats = { totalOrders: await co(f), pendingOrders: await co({ ...f, status: "pending" }), acceptedOrders: await co({ ...f, status: "accepted" }), cancelledOrders: await co({ ...f, status: "cancelled" }), completedOrders: await co({ ...f, status: "completed" }) }; }
    ok(res, { role: r, stats });
  } catch (e) { next(e); }
});

// eslint-disable-next-line no-unused-vars
app.use((err, _q, res, _n) => { console.error(err); fail(res, err?.status || 500, err?.code === 11000 ? "Duplicate record" : err?.message || "Server error"); });
initIndexes().then(() => console.log("Mongo indexes ready")).catch((e) => console.error("Index init failed", e.message));
// On Vercel the exported app is used as the serverless handler; only listen locally.
if (!process.env.VERCEL) app.listen(PORT, () => console.log(`Express API on http://localhost:${PORT}`));
export default app;
