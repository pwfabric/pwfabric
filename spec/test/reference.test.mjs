/**
 * Checks the spec against its reference implementation, the engine's
 * contracts package:
 *
 * 1. Every schema the generator knows, and every reference (twin) schema,
 *    names a schema file that exists.
 * 2. On every example, the reference schema gives the same verdict as the
 *    JSON Schema. A disagreement fails: it is the finding.
 * 3. The generated schemas on disk equal what the generator produces now.
 *
 * The contracts package is the workspace's own (packages/contracts), so a
 * change of a reference schema and its JSON Schema travel in one commit.
 * Build it first (`pnpm --filter @pwfabric/contracts build`); without it this
 * file fails, it does not skip.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildSchemas, schemaPath, serialize, SPEC_ROOT } from '../scripts/generate-schemas.mjs'
import { GENERATED, TWINS } from '../scripts/sources.mjs'

describe('reference implementation', () => {
  const schemaDir = join(SPEC_ROOT, 'schemas')
  const exampleDir = join(SPEC_ROOT, 'examples')
  const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
  const schemaNames = readdirSync(schemaDir)
    .filter((f) => f.endsWith('.schema.json'))
    .map((f) => f.slice(0, -'.schema.json'.length))

  it('names only schemas that exist', () => {
    for (const name of Object.keys(GENERATED)) expect(schemaNames).toContain(name)
    for (const name of Object.keys(TWINS)) expect(schemaNames).toContain(name)
  })

  for (const [name, twin] of Object.entries(TWINS)) {
    for (const expectation of ['valid', 'invalid']) {
      const dir = join(exampleDir, name, expectation)
      if (!existsSync(dir)) continue
      for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
        it(`${name} ${expectation}: ${f} — reference schema agrees`, () => {
          expect(twin(readJson(join(dir, f)))).toBe(expectation === 'valid')
        })
      }
    }
  }

  for (const [name, schema] of Object.entries(buildSchemas())) {
    it(`${name}.schema.json is what the generator produces (run "pnpm --filter @pwfabric/spec generate")`, () => {
      const onDisk = readFileSync(schemaPath(name), 'utf8').replace(/\r\n/g, '\n')
      expect(onDisk).toBe(serialize(schema))
    })
  }
})
