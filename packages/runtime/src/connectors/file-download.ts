/**
 * AUTHORISED DOWNLOADS: a file fetched through a connection with the
 * visitor's bearer token, kept as a blob, and saved under the name the server
 * gave it.
 *
 * A plain `<a href>` cannot do this: the browser does not send the token with
 * a navigation, so an API that wants one answers 401. The page declares the
 * `download` action (connection + path); the connection fetches with its own
 * token (the one for its resource), the bytes become a blob, and the file is
 * saved from a short-lived object address.
 *
 * @module @pwfabric/runtime/connectors/file-download
 */

/** A file a connection answered. */
export type DownloadedFile =
  | { readonly success: true; readonly blob: Blob; readonly filename?: string }
  | { readonly success: false; readonly error: string; readonly code?: number }

/** What a connection offers when it can fetch a file. A declared REST connection does; a bundled engine need not. */
export interface FileDownloader {
  download(path: string, options?: { readonly signal?: AbortSignal }): Promise<DownloadedFile>
}

export function isFileDownloader(value: unknown): value is FileDownloader {
  return !!value && typeof (value as { download?: unknown }).download === 'function'
}

/**
 * A name fit to save a file under: no directory part, no control character,
 * no character a file system refuses, not hidden or empty. `undefined` when
 * nothing usable is left.
 */
export function safeFileName(name: string): string | undefined {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+/, '').trim()
  return cleaned === '' || /^_+$/.test(cleaned) ? undefined : cleaned.slice(0, 200)
}

/**
 * The file name a `Content-Disposition` header names (RFC 6266 / RFC 5987):
 * `filename*=UTF-8''…` wins over `filename="…"`. `undefined` when it names none.
 */
export function fileNameFromDisposition(header: string | null | undefined): string | undefined {
  if (!header) return undefined
  const star = /filename\*\s*=\s*([^;]+)/i.exec(header)?.[1]?.trim()
  if (star) {
    const m = /^([A-Za-z0-9-]+)'[^']*'(.*)$/.exec(star)
    if (m) {
      try {
        const decoded = decodeURIComponent(m[2] ?? '')
        const safe = safeFileName(decoded)
        if (safe) return safe
      } catch {
        // an invalid escape: fall through to the plain filename
      }
    }
  }
  const quoted = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(header)?.[1]
  const bare = /filename\s*=\s*([^;"\s][^;]*)/i.exec(header)?.[1]?.trim()
  const raw = quoted !== undefined ? quoted.replace(/\\(.)/g, '$1') : bare
  return raw ? safeFileName(raw) : undefined
}

/** The last path segment of an address, as a fallback file name. */
export function fileNameFromPath(path: string): string | undefined {
  const last = (path.split(/[?#]/)[0] ?? '').split('/').filter(Boolean).pop()
  if (!last) return undefined
  try {
    return safeFileName(decodeURIComponent(last))
  } catch {
    return safeFileName(last)
  }
}

/** Saves a blob as a file: an object address on a hidden link, clicked, then let go. */
export function saveBlob(blob: Blob, filename: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob)
  const a = doc.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  a.style.display = 'none'
  doc.body.appendChild(a)
  a.click()
  a.remove()
  // After the browser has taken the address for the download.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
