import { auth } from "./auth.js";
import { fromNodeHeaders } from "better-auth/node";
import { getDb } from "./db.js";

export async function getSessionUser(req) {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session?.user) return null;
  const db = await getDb();
  const doc = (await db.collection("user").findOne({ email: session.user.email })) || null;
  return {
    id: String(session.user.id),
    name: session.user.name,
    email: session.user.email,
    image: doc?.image || session.user.image || null,
    role: doc?.role || session.user.role || "user",
    premium: Boolean(doc?.premium),
  };
}
export async function requireAuth(req, res, next) {
  try {
    req.user = await getSessionUser(req);
    if (!req.user) return res.status(401).json({ success: false, message: "Please login first" });
    next();
  } catch (e) { next(e); }
}
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) return res.status(403).json({ success: false, message: "Forbidden" });
    next();
  };
}
