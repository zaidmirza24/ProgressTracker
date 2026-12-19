import { describe, it, expect } from "vitest"
import User from "../../models/User.js"
import {
  createSuperAdmin,
  validateSuperAdminInput,
  BootstrapError,
  SUPER_ADMIN_MIN_PASSWORD_LENGTH
} from "../../scripts/createSuperAdmin.js"
import { makeUser } from "../factories/index.js"
import { api } from "../helpers/api.js"

// The bootstrap script is the only way into a fresh database, and it creates the most
// privileged account in the system — so the refusals matter as much as the happy path.

const VALID = { name: "First Admin", email: "First.Admin@Example.com", password: "a-long-enough-pass" }

const expectBootstrapError = async (promise, code) => {
  const err = await promise.catch(e => e)
  expect(err).toBeInstanceOf(BootstrapError)
  expect(err.code).toBe(code)
}

describe("createSuperAdmin", () => {
  it("creates an active super_admin on an empty database, with a normalized email", async () => {
    const created = await createSuperAdmin(VALID)

    expect(created.email).toBe("first.admin@example.com")
    const stored = await User.findById(created.id).lean()
    expect(stored.role).toBe("super_admin")
    expect(stored.isActive).toBe(true)
    expect(stored.name).toBe("First Admin")
  })

  it("stores a bcrypt hash, never the plaintext password", async () => {
    const created = await createSuperAdmin(VALID)
    const stored = await User.findById(created.id).lean()

    expect(stored.passwordHash).not.toBe(VALID.password)
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$/)
  })

  it("produces an account that can actually sign in through the real login endpoint", async () => {
    await createSuperAdmin(VALID)

    const res = await api()
      .post("/api/auth/login")
      .send({ email: "first.admin@example.com", password: VALID.password })
      .expect(200)
    expect(res.body.user.role).toBe("super_admin")
  })

  it("refuses when the email already exists, and leaves that user untouched", async () => {
    const existing = await makeUser({ role: "employee", email: "first.admin@example.com" })

    await expectBootstrapError(createSuperAdmin(VALID), "EMAIL_EXISTS")

    const stored = await User.findById(existing._id).lean()
    expect(stored.role).toBe("employee")
    expect(stored.passwordHash).toBe(existing.passwordHash)
    expect(await User.countDocuments()).toBe(1)
  })

  it("refuses to add a second super_admin unless explicitly allowed", async () => {
    await makeUser({ role: "super_admin" })

    await expectBootstrapError(createSuperAdmin(VALID), "SUPER_ADMIN_EXISTS")
    expect(await User.countDocuments({ role: "super_admin" })).toBe(1)

    await createSuperAdmin({ ...VALID, allowAdditional: true })
    expect(await User.countDocuments({ role: "super_admin" })).toBe(2)
  })

  it("does not count a deactivated super_admin as existing (recovery after lock-out)", async () => {
    await makeUser({ role: "super_admin", isActive: false })

    await createSuperAdmin(VALID)
    expect(await User.countDocuments({ role: "super_admin", isActive: true })).toBe(1)
  })

  it("rejects invalid input without writing anything", async () => {
    await expectBootstrapError(createSuperAdmin({ ...VALID, password: "short" }), "INVALID_INPUT")
    await expectBootstrapError(createSuperAdmin({ ...VALID, email: "not-an-email" }), "INVALID_INPUT")
    await expectBootstrapError(createSuperAdmin({ ...VALID, name: "   " }), "INVALID_INPUT")
    expect(await User.countDocuments()).toBe(0)
  })
})

describe("validateSuperAdminInput", () => {
  it("accepts a password at exactly the minimum length and rejects one character less", () => {
    const atMin = "x".repeat(SUPER_ADMIN_MIN_PASSWORD_LENGTH)
    expect(validateSuperAdminInput({ ...VALID, password: atMin }).errors).toEqual([])
    expect(validateSuperAdminInput({ ...VALID, password: atMin.slice(1) }).errors).toHaveLength(1)
  })

  it("reports every missing field at once rather than one per run", () => {
    const { errors } = validateSuperAdminInput({})
    expect(errors).toEqual([
      "ADMIN_NAME is required.",
      "ADMIN_EMAIL is required.",
      "ADMIN_PASSWORD is required."
    ])
  })
})
