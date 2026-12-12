/**
 * The local host: a small in-process implementation of the session and data
 * protocols (spec/session-protocol.md, spec/data-protocol.md) for development.
 *
 * It is NOT a production server. It keeps records in memory, signs in a
 * single development user without a password, and serves receipts from the
 * pwpack folder. `pwf dev` mounts it under a path prefix on its own HTTP
 * server; tests can mount it on their own.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

export interface LocalHostOptions {
  /** Absolute path of the pwpack folder (receipts, definitions, seed data). */
  readonly root: string
  /** Path prefix the host is mounted under, e.g. "/_host". */
  readonly prefix: string
  /** The development user signed in by the dev issuer. */
  readonly user?: { readonly id: string; readonly name: string; readonly email: string }
  /**
   * Serve the records READ-ONLY (`pwf run`): lists, reads, counts and
   * aggregates answer as under `pwf dev`, through the same store and query
   * path; a create, update or delete is refused with `403 READ_ONLY` —
   * after the refusals it meets under `pwf dev` (`401` signed out, `403
   * FORBIDDEN`, `404`), so a visitor who must sign in is told so first.
   */
  readonly readOnly?: boolean
  /**
   * The roles the development user signs in with (pwf dev --as); default:
   * every role auth.json declares. Anyone else signs in with none.
   */
  readonly roles?: readonly string[]
  /**
   * Which issuer an app of `topology: "external"` signs in at: the local
   * stand-in (`stand-in`, the default — no registration needed), or the
   * issuer `auth.json` declares (`declared`, pwf dev --issuer declared). With
   * `declared` the runner gets a real token for the app's connections, and
   * the host believes a door token only when the declared issuer signed it
   * (host/issuer-jwt.ts).
   */
  readonly issuer?: 'stand-in' | 'declared'
}

export interface LocalHost {
  /** Envelope fields the runner needs to reach this host (session, auth and data URLs). */
  envelopeEntries(origin: string): Readonly<Record<string, unknown>>
  /** Handles a request under `prefix`; resolves false when the path is not the host's. */
  handle(req: IncomingMessage, res: ServerResponse): Promise<boolean>
  /** Clears records and sessions. */
  reset(): void
  /**
   * Drops the records so the next read seeds them again from the app folder
   * (`app/content/`, `app/data/`, the entities). Sessions stay: `pwf dev`
   * calls it when those files change, and the developer stays signed in.
   */
  reseed(): void
}

/** Implemented in ./local-host.ts. */
export type CreateLocalHost = (options: LocalHostOptions) => LocalHost
