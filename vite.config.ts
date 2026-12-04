import { randomUUID } from 'node:crypto'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ command }) => {
  const buildId = command === 'build' ? process.env.RENDER_GIT_COMMIT || randomUUID() : ''

  return {
    define: { __SISCOUNT_BUILD_ID__: JSON.stringify(buildId) },
    plugins: [react(), tailwindcss(), {
      name: 'siscount-build-version',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) })
      }
    }],
    server: { port: 5173, strictPort: true }
  }
})
