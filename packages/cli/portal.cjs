#!/usr/bin/env node
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const binary = {
  'darwin-arm64': 'portal-cli',
  'win32-x64': 'portal-cli.exe',
}[process.platform + '-' + process.arch]
if (!binary) {
  console.error(
    'Portal CLI requires macOS Apple Silicon or Windows x64 with a matching Node.js installation.',
  )
  process.exit(1)
}
const flags = process.argv.slice(3)
const local = flags.slice(0, flags.includes('--') ? flags.indexOf('--') : flags.length).includes('--lan')
if (process.argv[2] === 'join' || (process.argv[2] === 'start' && !local)) {
  if (+process.versions.node.split('.')[0] < 22) {
    console.error('Portal sessions require Node.js 22 or newer.')
    process.exit(1)
  }
  import('./session.mjs')
    .then((m) => m.run())
    .catch((e) => {
      const message = /^[A-Z0-9_]+$/.test(e?.message)
        ? e.message
        : e?.code || 'SESSION_FAILED' + (e.status ? ' HTTP ' + e.status : '')
      if (process.argv.includes('--json')) console.log(JSON.stringify({ event: 'error', message }))
      else console.error(message)
      process.exit(1)
    })
  return
}
if (process.argv[2] === '--version') {
  console.log('portal-cli ' + require('./package.json').version)
  return
}
if (['--help', 'help', '-h'].includes(process.argv[2])) {
  console.log('portal-cli start [--qr] [--svg file] [--json] [--receive-dir path] [-- files...]')
  console.log(
    'portal-cli join [--lan] <ID | URL | --link-stdin | --qr-image path> [--json] [--receive-dir path]',
  )
}
const child = spawnSync(path.join(__dirname, 'native', binary), process.argv.slice(2), {
  stdio: 'inherit',
})
if (child.error) console.error(child.error.message)
process.exitCode = child.status ?? (child.signal === 'SIGINT' ? 130 : 1)
