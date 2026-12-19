import { describe, it, expect, beforeAll, afterAll } from "vitest"
import request from "supertest"
import { makeUser } from "../factories/index.js"

// The login rate limiter behind a reverse proxy (Render in production).
//
// Regression for ERR_ERL_UNEXPECTED_X_FORWARDED_FOR: without `trust proxy`, req.ip was
// the proxy's address for every request, so the whole office shared ONE login bucket.
// Here every supertest request comes from the same socket (standing in for the proxy)
// and carries a different X-Forwarded-For (standing in for different users).
//
// Isolated in its own file because the app must be imported AFTER TRUST_PROXY is set
// (app.js reads it once at module load), and the limiter's counter is module-level.

const LIMIT = 10
let app
let previous

beforeAll(async () => {
  previous = process.env.TRUST_PROXY
  process.env.TRUST_PROXY = "1"
  app = (await import("../../app.js")).default
})

afterAll(() => {
  if (previous === undefined) delete process.env.TRUST_PROXY
  else process.env.TRUST_PROXY = previous
})

const loginFrom = (ip, password) =>
  request(app).post("/api/auth/login")
    .set("X-Forwarded-For", ip)
    .send({ email: "proxied@test.local", password })

describe("POST /api/auth/login rate limiting behind a proxy", () => {
  it("keeps a separate bucket per real client IP", async () => {
    await makeUser({ email: "proxied@test.local" })

    for (let attempt = 1; attempt <= LIMIT; attempt++) {
      await loginFrom("203.0.113.1", `guess-${attempt}`).expect(401)
    }
    await loginFrom("203.0.113.1", "guess-11").expect(429)

    // A different user behind the same proxy must not be locked out by the first.
    await loginFrom("203.0.113.2", "guess-1").expect(401)
  })

  it("only trusts the last hop, so a spoofed leading X-Forwarded-For entry can't reset the bucket", async () => {
    // The proxy appends the real client IP; anything before it is client-supplied.
    await loginFrom("198.51.100.99, 203.0.113.1", "guess-12").expect(429)
  })
})
