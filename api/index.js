// Vercel serverless entry for the existing Express app.
// vercel.json rewrites every request to this function; index.js strips the
// /api/index.js prefix when Vercel includes it in req.url.
export { default } from "../index.js";
