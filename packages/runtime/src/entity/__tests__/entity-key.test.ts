import { describe, expect, it } from 'vitest'
import { ENTITY_KEY_SEPARATOR, entityKeyFor, namespacedEntityId } from '../entity-key.js'
import { createEntityFacade } from '../facade.js'
import type { EntityDefinition } from '../types.js'

const def = (id: string): EntityDefinition => ({ id, name: id, fields: [], relations: [], primaryKey: 'id' }) as never

describe('two connections, one entity type', () => {
  it('names the second connection\'s id <connection>::<type>', () => {
    expect(ENTITY_KEY_SEPARATOR).toBe('::')
    expect(namespacedEntityId('shop-b', 'order')).toBe('shop-b::order')
  })

  it('without the namespaced id registered, a source asks for the plain type, whatever its connection', () => {
    const registry = { has: (id: string) => id === 'order' }
    expect(entityKeyFor(registry as never, 'order', undefined)).toBe('order')
    expect(entityKeyFor(registry as never, 'order', 'shop-a')).toBe('order')
  })

  it('with it registered, that connection asks for its own and the other still asks for the plain one', () => {
    const facade = createEntityFacade()
    for (const name of ['shop-a', 'shop-b']) facade.connectors.register({ name, type: 'custom', query: async () => ({}) } as never)
    facade.registerEntity(def('order'), 'shop-a')
    // The plain id is taken: registering it again is the error this rule exists to avoid.
    expect(() => facade.registerEntity(def('order'), 'shop-b')).toThrow(/already registered/)
    facade.registerEntity(def(namespacedEntityId('shop-b', 'order')), 'shop-b')
    expect(entityKeyFor(facade.registry, 'order', 'shop-b')).toBe('shop-b::order')
    expect(entityKeyFor(facade.registry, 'order', 'shop-a')).toBe('order')
  })
})
