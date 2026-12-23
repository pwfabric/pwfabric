/**
 * @pwfabric/runner — public surface.
 *
 * `runApp` is the boot contract (`import { runApp } from './assets/runner.js'`
 * in the pwapp shell). The pure helpers are exported for unit tests and for
 * hosts that need the same envelope math (e.g. a host's own page runner).
 *
 * @module @pwfabric/runner
 */

export { runApp } from './run-app.js'
export { mountApp } from './mount-app.js'
export { createMcpToolAdapter } from './interaction/mcp-tools.js'
export type { InteractionCall, InteractionOptions, InteractionHandler, RegisterInteraction, RegisterOptions } from './interaction/controller.js'
export type { AppSource, AppInstance, MountAppOptions, PageOwner, RouterFactory } from './host-types.js'
export { hostOf, registerHost, APP_ATTR } from './host-registry.js'
export type { HostEntry } from './host-registry.js'
export { memoryAddress, hashAddress, pathAddress, prefixedAddress } from './address-adapters.js'
export type { AddressAdapter } from './address-adapters.js'
export { createHostedRouter } from './hosted-router.js'
export { authorizedBlocks, defaultBlockDecision, dynamicBlocks, staticBlocks } from './block-registry.js'
export type { BlockRegistry, StaticBlockModule } from './block-registry.js'
export { parseAppManifest, checkApp, scopedSession } from './app-manifest.js'
export type { AppManifest, AppRequires, AppIdentity, LocalizedText, HostCapabilities, AppStatus, AppCheck } from './app-manifest.js'
export { ownApiBaseOf, isOwnApiRef } from './api-base.js'
export { ownRecordsSource, ownRecordsCapabilities, ownRecordsReceipt } from './own-records.js'

// Pure envelope helpers
export { pageKeyOf, rewriteHrefs, assembleNav, assembleFooter, FOOTER_BAND_ID, receiptFilesOf, composeTitle, applyTitleTemplate, isTitleTemplate, fetchJson, doorHeaders, withVersion, addressStateKeys } from './helpers.js'

// The first frame of a page, as the runner hydrates it and the build paints it
export {
  STATIC_VIEWPORT,
  STATIC_VIEWPORT_MAX_WIDTH,
  STATIC_LAYOUT_ID,
  STATIC_PAGE_ATTR,
  FIRST_FRAME_CLOCK,
  SHARED_STYLE_ATTR,
  scopeSharedStyle,
  FRAME_CSS_ATTR,
  sharedStyleMarker,
  sharedStyleTexts,
  fillSharedStyles,
  PAGE_ATTR,
  FIRST_FRAME_SESSION_UNKNOWN,
  FIRST_FRAME_USER,
  anchorPageOf,
  pageBlocksOf,
  pageSurfaceOf,
  firstFrameDoorOf,
  firstFrameAuthState,
  firstFrameOptions,
  firstFrameLocale,
} from './first-frame.js'
export type { PageContext, PageSurface } from './first-frame.js'
export { assemblePage, currentPageHref, marksCurrentPage } from './layout.js'
export { localeStorageKey, mountLocaleSuggestion, preferredLocale } from './locale-suggestion.js'
export { colorSchemeScript, colorSchemeStorageKey, createColorScheme, followColorScheme, THEME_ATTR } from './color-scheme.js'
export type { HostAppearance } from './color-scheme.js'
export type { ColorScheme, ColorSchemeStore } from './color-scheme.js'
export { projectAppearanceRef } from './run-app.js'
export type { ToHref } from './helpers.js'

// Router
export { createRouter, resolveRouterMode, pathHref, hashHref } from './router.js'
export { descriptionOf, publicOriginOf, canonicalOf } from './description.js'
export { renderNotFound } from './not-found.js'

// Preview bridge (off by default; see preview-bridge.ts)
export {
  PREVIEW_MESSAGE,
  MAX_PREVIEW_MESSAGE_BYTES,
  createPreviewBridge,
  normalizeAllowedOrigins,
} from './preview-bridge.js'
export type {
  PreviewBridgeOptions,
  PreviewBridge,
  PreviewSurface,
  PreviewSurfaceUpdate,
} from './preview-bridge.js'
export type { RouterHandle, RouterLocales, RouterOptions } from './router.js'

// Auth (PKCE)
export {
  authScopeKey,
  pendingKeyFor,
  refreshTokenKeyFor,
  generateCodeVerifier,
  generateCodeChallenge,
  resolveEndpoints,
  discoveryUrlOf,
  clearDiscoveryCache,
  type OAuthEndpoints,
  buildAuthorizeUrl,
  savePendingPkce,
  takePendingPkce,
} from './pkce.js'
export type { KeyValueStorage, PkcePending } from './pkce.js'
export { createAuthBridge } from './auth.js'
export { sessionDataCache } from './data-cache.js'
export type { DataCache } from './data-cache.js'
export type { AuthBridge } from './auth.js'
export {
  applyAccountControl,
  applyAccountToSurface,
  accountUserFrom,
  buildAccountProp,
} from './apply-auth.js'
export type { AccountUser } from './apply-auth.js'
export { createAccountController, hasDoor } from './account-controller.js'
export type { AccountController, AccountControllerDeps, SignInMode } from './account-controller.js'
export { authErrorCode, authMethodsOf, authStateOf, authUserOf } from './auth-state.js'
export {
  shellThemeVars,
  shellDarkThemeVars,
  applyThemeVars,
  applyShellDarkMode,
  shellModePolicy,
  ensureShellStyles,
} from './shell-theme.js'
export type { ShellModePolicy } from './shell-theme.js'
export { THEME_PRESETS } from './theme-presets.js'
export { directionOf } from './document-language.js'

// Entity facade
export { extractEntityTypes, buildEntityFacade } from './entity-facade.js'
export type { EntityBinding } from './entity-facade.js'

// Types
export type {
  PwappProject,
  PwappNavigation,
  PwappFooterDeclaration,
  PwappFooterLink,
  PwappAccountDeclaration,
  PwappAccountLink,
  AccountPlacement,
  AccountProp,
  PwappAuth,
  PwappConnection,
  PwappConnections,
  SurfaceBlockNode,
  SurfaceReceipt,
  BlockManifest,
  PWFabricGlobal,
  RouterMode,
  RunAppOptions,
  PwappProviderButton,
} from './types.js'

export { mountSignInGate, isGated } from './sign-in-gate.js'
export type { SignInGateOptions } from './sign-in-gate.js'
export {
  mountSessionPill,
  sessionLabel,
  type SessionPill,
  type SessionPillOptions,
} from './session-pill.js'
export {
  appSessionKey,
  readAppSession,
  writeAppSession,
  clearAppSession,
  signIn,
  signOut,
  withProfile,
  startSocialSignIn,
  readGatewaySession,
  readAuthError,
  DEFAULT_START_URL,
  DEFAULT_GATEWAY_SESSION_URL,
  DEFAULT_GATEWAY_LOGOUT_URL,
  type AppSession,
  type AppSessionPrincipal,
  type AppDoor,
} from './app-session.js'
export { bootSession } from './boot-session.js'
export type { BootSessionInput, BootSessionResult } from './boot-session.js'
export {
  RUNNER_MESSAGE_IDS,
  RENDERER_MESSAGE_IDS,
  NO_MESSAGES,
  labelWith,
  AUTH_ERROR_CODES,
  PROVIDER_LABEL_METHODS,
  runnerMessages,
  pluralProblems,
  authErrorMessage,
  providerLabel,
} from './messages.js'
export type { RunnerMessageId, RunnerMessages, AuthErrorCode } from './messages.js'
export { createAppLibrary, httpLibrarySource } from './app-library.js'
export type { AppBundle, AppLibrary, AppLibraryOptions, LibraryEntry, LibrarySource, OpenOptions } from './app-library.js'

// Which sources a page only writes to (never fetched): the runtime's rule, for the CLI's checks.
export { writeOnlySourceIds } from '@pwfabric/runtime/render/write-only-sources'
