import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
fs.rmSync('packages/sdk/dist', { recursive: true, force: true })
execFileSync(
  process.execPath,
  [
    'node_modules/typescript/bin/tsc',
    '--strict',
    '--skipLibCheck',
    '--stripInternal',
    '--declaration',
    '--emitDeclarationOnly',
    '--target',
    'ES2022',
    '--module',
    'ESNext',
    '--moduleResolution',
    'Bundler',
    '--rootDir',
    'packages/sdk/src',
    '--outDir',
    'packages/sdk/dist',
    'packages/sdk/src/index.ts',
  ],
  { stdio: 'inherit' },
)
for (const file of fs.readdirSync('packages/sdk/dist')) {
  const path = 'packages/sdk/dist/' + file
  fs.writeFileSync(path, fs.readFileSync(path, 'utf8').replace(/from '([.][^']*)'/g, "from '$1.js'"))
}
const config = {
  entryPoints: ['packages/sdk/src/index.ts'],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
}
await build({ ...config, outfile: 'packages/sdk/dist/index.js', define: { __PORTAL_CLI__: 'false' } })
await build({ ...config, outfile: 'packages/cli/session-sdk.mjs', define: { __PORTAL_CLI__: 'true' } })
fs.writeFileSync(
  'packages/sdk/dist/NOTICE.txt',
  ['qrcode/license', 'dijkstrajs/LICENSE.md']
    .map((name) => fs.readFileSync('node_modules/' + name, 'utf8'))
    .join('\n'),
)
fs.copyFileSync('packages/sdk/dist/NOTICE.txt', 'packages/cli/NOTICE.txt')
