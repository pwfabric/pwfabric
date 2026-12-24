/**
 * Which module a block descriptor names.
 *
 * A block type is a name inside one app: two apps in one page may each have
 * a `card` with other code. So a module is told by its type and its content
 * hash; one without a hash (a host's own module, never fetched) by its type
 * and address.
 *
 * @module @pwfabric/runtime/render/module-key
 */
import type { DynamicBlockDescriptor } from '@pwfabric/contracts'

export function moduleKeyOf(descriptor: DynamicBlockDescriptor): string {
  return `${descriptor.blockType}\u0000${descriptor.integrity?.trim() || descriptor.moduleUrl}`
}
