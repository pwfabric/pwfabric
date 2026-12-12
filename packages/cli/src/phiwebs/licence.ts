/**
 * The signed licence file (`phiwebs-licence/1`): an Ed25519 signature, made by
 * the market, over the canonical JSON of its `licence` member. pwf only
 * verifies it, offline, against the market's public key; it takes no decision
 * from it (there is no licence check at run time).
 */
import { createPublicKey, verify } from 'node:crypto'
import { z } from 'zod'

export const LICENCE_FILE_FORMAT = 'phiwebs-licence/1'

/** Object keys sorted at every level, no whitespace, undefined members left out: the bytes the signature covers. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
}

export const licenceFileSchema = z.object({
  format: z.literal(LICENCE_FILE_FORMAT),
  licence: z.object({
    licenceId: z.string().min(1),
    organisationId: z.string().min(1),
    grants: z.array(z.object({ packId: z.string().min(1), coversUntil: z.string().min(1) })),
    issuedAt: z.string().min(1),
  }),
  signature: z.object({ alg: z.literal('Ed25519'), keyId: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/), value: z.string().min(1) }),
})
export type LicenceFile = z.infer<typeof licenceFileSchema>

/** Whether `file`'s signature verifies against the public key (SPKI PEM). Throws when the key is not an Ed25519 public key. */
export function verifyLicenceFile(file: LicenceFile, publicKeyPem: string): boolean {
  const key = createPublicKey(publicKeyPem)
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('the licence public key is not an Ed25519 key')
  return verify(null, Buffer.from(canonicalJson(file.licence), 'utf8'), key, Buffer.from(file.signature.value, 'base64'))
}
