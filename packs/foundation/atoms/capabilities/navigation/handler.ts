/**
 * platform/navigation capability (pack atom)
 *
 * Declares that the app has pages to move between; the router is the runner's.
 * Ships in the foundation pack.
 *
 * @module capabilities/navigation/handler
 */

import { defineCapability, passthroughContract } from '@pwfabric/core'

// configSchema now lives in manifest.json (JSON) — definitions are JSON,
// only real executable logic stays here.

export const navigationCapability = defineCapability()
  .id('platform/navigation')
  .name('Navigation')
  .description('Multi-page surface navigation')
  .version('1.0.0')
  .state('stable')
  .tags(['navigation', 'routing', 'url'])
  .contract(passthroughContract)
  // Routing is the runner's and the build's: the app's links are relative and
  // its router writes them. Nothing here resolves a path.
  .execute(async () => ({ success: true }))
  .build()
