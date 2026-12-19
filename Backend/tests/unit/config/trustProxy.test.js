import { describe, it, expect } from "vitest"
import { resolveTrustProxy } from "../../../config/trustProxy.js"

describe("resolveTrustProxy", () => {
  it("is off by default (local dev talks to Express directly)", () => {
    expect(resolveTrustProxy({})).toBe(false)
  })

  it("trusts exactly one hop on Render", () => {
    expect(resolveTrustProxy({ RENDER: "true" })).toBe(1)
  })

  it("parses an explicit hop count", () => {
    expect(resolveTrustProxy({ TRUST_PROXY: "2" })).toBe(2)
    expect(resolveTrustProxy({ TRUST_PROXY: " 1 " })).toBe(1)
  })

  it("lets an explicit TRUST_PROXY override the Render default", () => {
    expect(resolveTrustProxy({ RENDER: "true", TRUST_PROXY: "false" })).toBe(false)
    expect(resolveTrustProxy({ RENDER: "true", TRUST_PROXY: "0" })).toBe(false)
    expect(resolveTrustProxy({ RENDER: "true", TRUST_PROXY: "2" })).toBe(2)
  })

  it("passes subnet / keyword strings through to Express", () => {
    expect(resolveTrustProxy({ TRUST_PROXY: "loopback" })).toBe("loopback")
    expect(resolveTrustProxy({ TRUST_PROXY: "10.0.0.0/8, 127.0.0.1" })).toBe("10.0.0.0/8, 127.0.0.1")
  })

  it("refuses `true`, which would let clients spoof their IP past the rate limiter", () => {
    expect(() => resolveTrustProxy({ TRUST_PROXY: "true" })).toThrow(/not allowed/)
    expect(() => resolveTrustProxy({ TRUST_PROXY: "TRUE" })).toThrow(/not allowed/)
  })
})
