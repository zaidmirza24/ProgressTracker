import { pathToFileURL } from "url"
import mongoose from "mongoose"
import bcrypt from "bcryptjs"
import User from "../models/User.js"

// Bootstraps the first Super Admin on an empty database (e.g. a fresh Atlas cluster).
//
// WHY THIS EXISTS: there is no public signup — every user is created by a Super Admin
// from the Organization page. So a brand-new database has no way in. seed.js is NOT the
// answer for a real cluster: it wipes every collection and fills it with demo users that
// all share the password "password123".
//
// This script writes exactly one user and never deletes or modifies anything.
//
// Credentials come from environment variables, never from source code or CLI args
// (CLI args show up in process listings). The password is never logged.
//
// Usage (PowerShell, from Backend/):
//   $env:MONGODB_URI    = "<connection string>"
//   $env:ADMIN_NAME     = "Your Name"
//   $env:ADMIN_EMAIL    = "you@company.com"
//   $env:ADMIN_PASSWORD = "<at least 12 characters>"
//   node scripts/createSuperAdmin.js
//
// By default it refuses if an active Super Admin already exists, so it can't be used to
// quietly add a second all-powerful account to a live database. Pass --additional if
// that really is the intent.

// Stricter than the app-wide 6-char minimum on purpose: this account has unrestricted
// access to every user, task and report in the organization.
export const SUPER_ADMIN_MIN_PASSWORD_LENGTH = 12

// Deliberately loose — catches typos like a missing "@" or domain, not full RFC 5322.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export class BootstrapError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

export const validateSuperAdminInput = ({ name, email, password }) => {
  const errors = []
  const trimmedName = typeof name === "string" ? name.trim() : ""
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : ""

  if (!trimmedName) errors.push("ADMIN_NAME is required.")
  if (!normalizedEmail) errors.push("ADMIN_EMAIL is required.")
  else if (!EMAIL_PATTERN.test(normalizedEmail)) errors.push("ADMIN_EMAIL is not a valid email address.")
  if (typeof password !== "string" || password.length === 0) {
    errors.push("ADMIN_PASSWORD is required.")
  } else if (password.length < SUPER_ADMIN_MIN_PASSWORD_LENGTH) {
    errors.push(`ADMIN_PASSWORD must be at least ${SUPER_ADMIN_MIN_PASSWORD_LENGTH} characters.`)
  }

  return { errors, name: trimmedName, email: normalizedEmail }
}

export const createSuperAdmin = async ({ name, email, password, allowAdditional = false }) => {
  const input = validateSuperAdminInput({ name, email, password })
  if (input.errors.length > 0) {
    throw new BootstrapError(input.errors.join("\n"), "INVALID_INPUT")
  }

  const existingUser = await User.findOne({ email: input.email }).select("_id role isActive").lean()
  if (existingUser) {
    throw new BootstrapError(
      `A user with email ${input.email} already exists (role: ${existingUser.role}, active: ${existingUser.isActive}). Nothing was changed.`,
      "EMAIL_EXISTS"
    )
  }

  if (!allowAdditional) {
    const activeSuperAdmins = await User.countDocuments({ role: "super_admin", isActive: true })
    if (activeSuperAdmins > 0) {
      throw new BootstrapError(
        `This database already has ${activeSuperAdmins} active Super Admin(s). Nothing was changed. ` +
          "Re-run with --additional if you really want another one.",
        "SUPER_ADMIN_EXISTS"
      )
    }
  }

  const passwordHash = await bcrypt.hash(password, 10)

  try {
    const user = await User.create({
      name: input.name,
      email: input.email,
      passwordHash,
      role: "super_admin",
      isActive: true
    })
    return { id: user._id.toString(), name: user.name, email: user.email }
  } catch (err) {
    // Another run (or the app) created the same email between our check and this write;
    // the unique index on email is the real guard.
    if (err?.code === 11000) {
      throw new BootstrapError(`A user with email ${input.email} already exists. Nothing was changed.`, "EMAIL_EXISTS")
    }
    throw err
  }
}

// pathToFileURL handles Windows drive letters and spaces; hand-rolled string
// munging of process.argv[1] does not.
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  const uri = process.env.MONGODB_URI
  const maskedUri = uri ? uri.replace(/\/\/[^@]*@/, "//***@") : ""

  // No localhost fallback here (unlike other scripts): creating an admin account in the
  // wrong database by accident is worse than failing loudly.
  if (!uri) {
    console.error("MONGODB_URI is not set. Point it at the cluster you want to bootstrap.")
    process.exit(1)
  }

  mongoose.connect(uri)
    .then(async () => {
      const created = await createSuperAdmin({
        name: process.env.ADMIN_NAME,
        email: process.env.ADMIN_EMAIL,
        password: process.env.ADMIN_PASSWORD,
        allowAdditional: process.argv.includes("--additional")
      })

      console.log("\nSuper Admin created")
      console.log(`  database: ${maskedUri}`)
      console.log(`  name:     ${created.name}`)
      console.log(`  email:    ${created.email}`)
      console.log(`  id:       ${created.id}`)
      console.log("\n  Sign in with this email and the password you set.")
      console.log("  Clear ADMIN_PASSWORD from your shell now (Remove-Item Env:ADMIN_PASSWORD).")
      await mongoose.disconnect()
    })
    .catch(async (err) => {
      if (err instanceof BootstrapError) {
        console.error(`\nNot created:\n${err.message}`)
      } else {
        console.error("\nSuper Admin bootstrap failed:", err.message)
      }
      await mongoose.disconnect().catch(() => {})
      process.exit(1)
    })
}
