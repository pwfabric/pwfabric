/**
 * Bundle integrity: no React, no renderer. The block loader, the connector
 * loader and the capability loader share it, and the headless entry reaches it
 * through the capability loader.
 */

/**
 * SHA-256 verify the fetched bundle bytes against `descriptor.integrity`.
 *
 * Accepted formats:
 * - bare 64-char hex (the format `bundleHash` is stored in DB / listing
 *   metadata)
 * - SRI-style `sha256-<base64>` (allowed for forward-compat with W3C
 *   subresource-integrity strings)
 *
 * Empty / missing integrity is treated as a hard failure — this is a
 * security boundary, not a hint.
 *
 * Exported for unit tests; runtime callers go through their loader.
 */
export async function verifyIntegrity(
  bytes: ArrayBuffer,
  integrity: string,
  blockType: string
): Promise<void> {
  if (!integrity) {
    throw new Error(`Missing integrity for ${blockType}; refusing to evaluate bundle`)
  }
  const computed = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const computedHex = bytesToHex(computed)
  const expected = integrity.trim()

  if (/^[0-9a-f]{64}$/i.test(expected)) {
    if (computedHex.toLowerCase() !== expected.toLowerCase()) {
      throw new Error(`Integrity check failed for ${blockType}`)
    }
    return
  }

  const sriMatch = /^sha256-(.+)$/i.exec(expected)
  if (sriMatch) {
    const expectedB64 = sriMatch[1] ?? ''
    const computedB64 = bytesToBase64(computed)
    if (expectedB64.replace(/=+$/, '') !== computedB64.replace(/=+$/, '')) {
      throw new Error(`Integrity check failed for ${blockType}`)
    }
    return
  }

  throw new Error(`Unrecognized integrity format for ${blockType}`)
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (const v of bytes) {
    out += v.toString(16).padStart(2, '0')
  }
  return out
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (const v of bytes) {
    bin += String.fromCharCode(v)
  }
  return btoa(bin)
}
