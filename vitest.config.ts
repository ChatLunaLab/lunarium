import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['packages/*/*/tests/**/*.{test,spec}.ts'],
    pool: 'forks',
    execArgv: ['--expose-internals', '--import', '@cordisjs/unyaml', '--import', '@oxc-node/core/register'],
    experimental: { viteModuleRunner: false, nodeLoader: false },
    restoreMocks: true
  }
})
