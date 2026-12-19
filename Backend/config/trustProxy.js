// Resolves Express's `trust proxy` setting.
//
// Why it matters: behind a reverse proxy / load balancer (Render, in production), the
// TCP peer of every request is the proxy, not the user. Without `trust proxy`, `req.ip`
// is the proxy's address, so the per-IP login rate limiter (routes/auth.js) lumps the
// whole office into ONE bucket — ten logins across everyone and nobody can log in for
// 15 minutes. express-rate-limit detects this (ERR_ERL_UNEXPECTED_X_FORWARDED_FOR).
//
// Why not `true`: trusting every hop lets a client spoof X-Forwarded-For and pick its
// own IP, which defeats the rate limiter entirely. We trust a fixed number of hops (or
// an explicit subnet list) instead, and refuse `true`.
//
// Resolution order:
//   1. TRUST_PROXY env var — a hop count ("1"), "false"/"0", or an Express subnet
//      string ("loopback", "10.0.0.0/8, 127.0.0.1").
//   2. Running on Render (Render sets RENDER=true on every service) → 1 hop.
//   3. Otherwise false — local dev hits Express directly, no proxy to trust.
export const resolveTrustProxy = (env = process.env) => {
  const raw = env.TRUST_PROXY?.trim()

  if (raw) {
    const lowered = raw.toLowerCase()
    if (lowered === "false" || raw === "0") return false
    if (lowered === "true") {
      throw new Error(
        "TRUST_PROXY=true is not allowed: it lets clients spoof their IP via X-Forwarded-For " +
        "and bypass the login rate limiter. Use a hop count (e.g. 1) or a subnet list instead."
      )
    }
    if (/^\d+$/.test(raw)) return Number(raw)
    return raw
  }

  if (env.RENDER === "true") return 1
  return false
}
