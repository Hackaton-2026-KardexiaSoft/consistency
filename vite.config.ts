import { randomUUID } from 'node:crypto'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const THEME = '#141C2E'
const BACKGROUND = '#F5F4EF'

export default defineConfig(({ command }) => {
  const buildId = command === 'build' ? process.env.RENDER_GIT_COMMIT || randomUUID() : ''

  return {
    define: { __SISCOUNT_BUILD_ID__: JSON.stringify(buildId) },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'siscount-build-version',
        apply: 'build',
        generateBundle() {
          this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) })
        }
      },
      VitePWA({
        // La actualización la decide la app (VersionUpdate): no recarga mientras alguien edita.
        registerType: 'prompt',
        injectRegister: false,
        manifest: {
          id: '/',
          name: 'Siscount · Gestión contable y fiscal',
          short_name: 'Siscount',
          description: 'Tareas, tiempos, obligaciones fiscales y reportes del despacho contable.',
          lang: 'es-MX',
          dir: 'ltr',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          theme_color: THEME,
          background_color: BACKGROUND,
          categories: ['business', 'finance', 'productivity'],
          icons: [
            { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          // Accesos directos (menú contextual del icono instalado). La portada redirige según el rol.
          shortcuts: [
            { name: 'Tareas', url: '/?ir=tasks', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
            { name: 'Registro de tiempos', url: '/?ir=time-tracker', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
            { name: 'Obligaciones fiscales', url: '/?ir=obligations', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
            { name: 'Calendario fiscal', url: '/?ir=calendar', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          // El paquete principal y exceljs superan el límite por omisión de 2 MiB.
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          navigateFallback: 'index.html',
          // Rutas que no son de la app: autenticación de Firebase y el archivo de versión.
          navigateFallbackDenylist: [/^\/__\//, /^\/version\.json$/],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com',
              handler: 'StaleWhileRevalidate',
              options: { cacheName: 'google-fonts-css' },
            },
            {
              urlPattern: ({ url }) => url.origin === 'https://fonts.gstatic.com',
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts',
                expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        devOptions: { enabled: false },
      }),
    ],
    server: { port: 5173, strictPort: true }
  }
})
