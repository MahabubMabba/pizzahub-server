// Vercel catch-all serverless entry: every /api/* request is routed to the
// existing Express app with its original path preserved (unlike a rewrite to
// /index.js, which replaces req.url and loses /api/... routes).
export { default } from "../index.js";
