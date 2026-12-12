/**
 * The id an entity type is registered under when TWO connections serve it.
 *
 * The facade's entity registry holds one definition per id, and a connector is
 * bound to an id. Two connections that both serve `order` (two APIs, two
 * tenants of one API) used to meet at "Entity type 'order' is already
 * registered", and the second one's blocks drew their fallback. The rule:
 *
 *  - a source names its connection (`connector`), so a read or a write is
 *    always addressed to ONE connection;
 *  - the first connection to bind a type holds the plain id (`order`), exactly
 *    as before; every later connection to bind it holds `<connection>::<type>`;
 *  - the facade path of a source that names a connection asks for its id with
 *    {@link entityKeyFor}: the namespaced one when the registry has it, else
 *    the plain id.
 *
 * A connection name carries no `::` (names are letters, digits, `_` and `-`),
 * so a namespaced id never collides with a type id.
 */
export const ENTITY_KEY_SEPARATOR = '::'

/** `<connection>::<type>`: the id a connection's records of a type hold when the plain id is another connection's. */
export function namespacedEntityId(connection: string, entityType: string): string {
  return `${connection}${ENTITY_KEY_SEPARATOR}${entityType}`
}

/** The id to ask the facade for: the connection's own when it was registered under one, else the type id. */
export function entityKeyFor(registry: { has(id: never): boolean }, entityType: string, connection: string | undefined): string {
  if (!connection) return entityType
  const own = namespacedEntityId(connection, entityType)
  return registry.has(own as never) ? own : entityType
}
