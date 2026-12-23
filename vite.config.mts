import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import ts from 'typescript'
import { writeFileSync, readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import release from './services/signaling/release.json' with { type: 'json' }

const sizes = Object.fromEntries(
  [release.mac, release.win].map((file) => {
    const path = resolve('dist', file)
    return [file, existsSync(path) ? (statSync(path).size / 1048576).toFixed(1) + ' MiB' : '']
  }),
)
const pairOrigin = process.env.PORTAL_PAIR_ORIGIN || 'http://127.0.0.1:8788'
export default defineConfig({
  root: 'apps/web',
  base: './',
  publicDir: false,
  resolve: { tsconfigPaths: true },
  define: { __SIZES__: JSON.stringify(sizes) },
  plugins: [
    react(),
    {
      name: 'portal-pwa',
      writeBundle({ dir }) {
        if (!dir) throw Error('Missing build directory')
        const assets = readdirSync(dir)
          .filter((path) => /\.(js|css|png|svg|webmanifest)$/.test(path) && path !== 'sw.js')
          .sort()
        const shell = readFileSync(resolve(dir, 'index.html'), 'utf8')
        const hash = createHash('sha256').update(shell)
        for (const file of assets) hash.update(file).update(readFileSync(resolve(dir, file)))
        const version = hash.digest('hex').slice(0, 16)
        const code = ts.transpileModule(readFileSync('apps/web/src/pwa/sw.ts', 'utf8'), {
          compilerOptions: { target: ts.ScriptTarget.ES2022 },
        }).outputText
        writeFileSync(
          resolve(dir, 'sw.js'),
          'const PORTAL_BUILD=' + JSON.stringify({ version, assets, shell }) + ';\n' + code,
        )
      },
      generateBundle() {
        for (const fileName of ['portal-512.png', 'portal-maskable.png']) {
          this.emitFile({ type: 'asset', fileName, source: readFileSync('apps/web/assets/' + fileName) })
        }
      },
    },
    {
      name: 'portal-notices',
      generateBundle() {
        const licenses = [
          'apps/web/src/components/LICENSE-shadcn',
          'apps/web/src/components/LICENSE-octicons',
          'node_modules/qrcode/license',
          'node_modules/dijkstrajs/LICENSE.md',
          ...[
            'react',
            'react-dom',
            'lucide-react',
            '@radix-ui/react-dropdown-menu',
            '@radix-ui/react-dialog',
            '@radix-ui/react-alert-dialog',
            'jsqr',
            '@tanstack/react-router',
          ].map((p) => 'node_modules/' + p + '/LICENSE'),
        ]
        this.emitFile({
          type: 'asset',
          fileName: 'licenses.txt',
          source: licenses.map((f) => readFileSync(f, 'utf8')).join('\n'),
        })
      },
    },
  ],
  server: {
    proxy: {
      '^/(store/[a-f0-9]{32}/)?pair$': {
        target: pairOrigin,
        changeOrigin: true,
        configure(proxy) {
          // Preserve same-origin checks when Vite forwards to the local Pages emulator.
          const upstream = new URL(pairOrigin)
          if (!['localhost', '127.0.0.1'].includes(upstream.hostname)) return
          proxy.on('proxyReq', (outgoing, req) => {
            if (req.headers.origin === 'http://' + req.headers.host)
              outgoing.setHeader('origin', upstream.origin)
          })
        },
      },
    },
  },
  build: {
    target: 'es2022',
    outDir: '../../build/web',
    emptyOutDir: true,
    assetsDir: '',
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    rolldownOptions: {
      output: {
        entryFileNames: 'app-[hash].js',
        chunkFileNames: '[name]-[hash].js',
        assetFileNames: '[name][extname]',
      },
    },
  },
  worker: { format: 'es', rolldownOptions: { output: { entryFileNames: '[name]-[hash].js' } } },
})
