/**
 * Image Adapters
 *
 * How the renderer draws an image. The engine ships the plain `<img>`
 * adapter; a host with its own image pipeline (a framework's image component,
 * a CDN's resizer) implements `ImageAdapter` itself and passes it as
 * `imageAdapter`. The engine names no framework (5.0).
 *
 * @module @pwfabric/runtime/adapters
 */

// Types
export type { ImageAdapter, ImageAdapterProps } from './types.js'

// Adapters
export { DefaultImageAdapter } from './default-image.js'
