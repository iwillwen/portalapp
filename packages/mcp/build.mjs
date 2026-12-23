import { build } from 'esbuild'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
await mkdir('dist', { recursive: true })
await build({
  entryPoints: ['../sdk/src/index.ts'], bundle: true, platform: 'browser',
  format: 'esm', target: 'es2022', define: { __PORTAL_CLI__: 'true' },
  outfile: 'dist/session.mjs',
})
await writeFile('dist/NOTICE.txt', (await Promise.all(
  ['qrcode/license', 'dijkstrajs/LICENSE.md'].map(path => readFile(new URL(import.meta.resolve(path)), 'utf8'))
)).join('\n'))
