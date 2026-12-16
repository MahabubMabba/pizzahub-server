import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { getDb } from "./db.js";

const ALLOWED_ROLES = ["user", "vendor"];
export const auth = betterAuth({
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:8000",
  trustedOrigins: (process.env.CLIENT_URL || "http://localhost:3000").split(",").map((s) => s.trim()),
  // In production the client and API are on different domains (e.g. two Vercel
  // subdomains) — cross-site cookies need SameSite=None + Secure, otherwise the
  // browser never sends the session cookie back to the API.
  ...(process.env.BETTER_AUTH_URL?.startsWith("https")
    ? { advanced: { defaultCookieAttributes: { sameSite: "none", secure: true } } }
    : {}),
  database: mongodbAdapter(await getDb()),
  emailAndPassword: { enabled: true },
  socialProviders: {
    google: { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET },
  },
  user: {
    additionalFields: {
      role: { type: "string", required: false, defaultValue: "user" },
      premium: { type: "boolean", required: false, defaultValue: false, input: false },
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => ({
          data: { ...user, role: ALLOWED_ROLES.includes(user.role) ? user.role : "user", premium: false },
        }),
      },
    },
  },
});
