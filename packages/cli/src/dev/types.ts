/**
 * The contract between `pwf dev` (./server.ts, written by the dev lane) and
 * the rest of the CLI.
 *
 * `pwf dev` watches a pwpack folder, compiles its atoms with the engine's
 * compiler, builds an envelope from the folder, and serves a page that boots
 * the runner against it. When the app declares data or sign-in, it mounts a
 * local host (../host) that implements the session and data protocols.
 */

import type { LocalHost } from '../host/index.js'

export interface DevServerOptions {
  /** Absolute path of the pwpack folder to serve. */
  readonly root: string
  /** Port to listen on; 0 picks a free port. Default 4600. */
  readonly port?: number
  /** Host interface to bind. Default 127.0.0.1. */
  readonly hostname?: string
  /**
   * Further Host names the server answers to, beside its interface's own and
   * localhost (`pwf dev --allow-host`): for a preview reached through a proxy
   * or a name of its own. Bare names, exact, no wildcard. Default none.
   */
  readonly allowHosts?: readonly string[]
  /** Mount a local host for data and sign-in. Default: only when the app declares them. */
  readonly localHost?: boolean | LocalHost
  /** The roles the local host signs the development user in with (pwf dev --as). Default: every declared role. */
  readonly roles?: readonly string[]
  /** `topology: "external"`: sign in at the declared issuer, not the local stand-in (pwf dev --issuer declared). */
  readonly issuer?: 'stand-in' | 'declared'
  /** Called with human-readable progress lines. */
  readonly log?: (line: string) => void
  /** Print an engine failure with its stack trace. Default false: its message only. */
  readonly debug?: boolean
  /**
   * Origins (`scheme://host[:port]`, as a browser sends them, see
   * `parseCorsOrigin`) whose pages may read the app's files and the local
   * host across origins (`pwf dev --cors`). Default none: no CORS at all.
   */
  readonly cors?: readonly string[]
  /**
   * How the app routes — `pwf build --router` — served as `pwf run` serves
   * that build. Default hash.
   */
  readonly router?: 'hash' | 'path' | 'auto'
  /** The path the app is served under, for `path` and `auto` (`/docs/`). Default `/`. */
  readonly base?: string
}

export interface DevServer {
  /** The URL the app is served at, e.g. http://127.0.0.1:4600/. */
  readonly url: string
  /** Rebuilds now (the watcher also rebuilds on change). */
  rebuild(): Promise<DevBuildResult>
  /** Stops the watcher and the HTTP server. */
  close(): Promise<void>
}

export interface DevBuildResult {
  /** The app was assembled and its pages are served; `diagnostics` may still hold errors `pwf build` refuses it for. */
  readonly ok: boolean
  /** Atoms compiled in this build. */
  readonly compiled: number
  /** Compiler and validation diagnostics, already formatted for a terminal. */
  readonly diagnostics: readonly string[]
  readonly ms: number
}

/** Implemented in ./server.ts. */
export type StartDevServer = (options: DevServerOptions) => Promise<DevServer>
