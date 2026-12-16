import { MongoClient } from "mongodb";

// One reusable client for the whole process; never close per-request
// (that caused MongoTopologyClosedError). Cached on globalThis so serverless
// (Vercel) warm instances reuse the same connection promise.
let clientPromise = globalThis.__mongoClientPromise || null;
export function getClient() {
  if (!clientPromise) {
    const client = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 10, minPoolSize: 1 });
    clientPromise = client.connect();
    globalThis.__mongoClientPromise = clientPromise;
    clientPromise.catch(() => { clientPromise = null; globalThis.__mongoClientPromise = null; });
  }
  return clientPromise;
}
export async function getDb() {
  const client = await getClient();
  return client.db(process.env.MONGODB_DB || "pizzahub");
}
export async function initIndexes() {
  const db = await getDb();
  // Note: the unique email index on `user` is managed by Better Auth itself.
  await Promise.allSettled([
    db.collection("payments").createIndex({ stripeSessionId: 1 }, { unique: true }),
    db.collection("payments").createIndex({ userId: 1 }),
    db.collection("products").createIndex({ vendorId: 1, createdAt: -1 }),
    db.collection("products").createIndex({ status: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ customerId: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ vendorId: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ status: 1 }),
  ]);
}
