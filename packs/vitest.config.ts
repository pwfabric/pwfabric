import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vitest/config'

// One Vitest project per pack here that has tests under `<pack>/test/`. They are
// behaviour tests (jsdom): what a block draws and sends, rendered with this
// workspace's engine sources (@pwfabric/* are workspace links, not npm).
const packs = readdirSync(__dirname).filter((id) => {
  const dir = join(__dirname, id, 'test')
  return existsSync(join(__dirname, id, 'pwpack.json')) && existsSync(dir) && readdirSync(dir).some((f) => /\.test\.tsx?$/.test(f))
})

export default defineConfig({
  test: {
    projects: packs.map((id) => ({
      extends: true,
      test: {
        name: id,
        root: join(__dirname, id),
        include: ['test/**/*.test.{ts,tsx}'],
        environment: 'jsdom',
        // A block draws no word of its own; outside a test's own messages it
        // reads the stand-in app's words (test-support/app-words.ts).
        setupFiles: [join(__dirname, 'test-support', 'app-words.ts')],
      },
    })),
  },
  esbuild: { jsx: 'automatic' },
  // One React for the tests and for the engine packages.
  resolve: { dedupe: ['react', 'react-dom'] },
})
