#!/usr/bin/env node
const {spawnSync} = require('node:child_process')
const path = require('node:path')
const binary = {
  'darwin-arm64': 'portal-cli',
  'win32-x64': 'portal-cli.exe'
}[process.platform + '-' + process.arch]
if (!binary) {
  console.error('Portal CLI requires macOS Apple Silicon or Windows x64 with a matching Node.js installation.')
  process.exit(1)
}
const child = spawnSync(path.join(__dirname, 'native', binary), process.argv.slice(2), {stdio:'inherit'})
if (child.error) console.error(child.error.message)
process.exitCode = child.status ?? (child.signal === 'SIGINT' ? 130 : 1)
