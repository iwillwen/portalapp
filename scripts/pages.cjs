const fs = require('node:fs')
const dir = 'build/cloudflare-pages/'
fs.rmSync(dir, {recursive:true, force:true})
fs.mkdirSync(dir+'_worker.js', {recursive:true})
const assets = 'portal.png style.css mark.svg transfer.svg lan.js phone.js ui.js pair.js save.js scan.js decoder.js qr.js desk.js entry.js'.split(' ')
for (const name of assets) fs.copyFileSync('ui/'+name, dir+name)
const html = name => fs.readFileSync('ui/'+name+'.html','utf8')
const folder = html('folder')
const templates = {
  assets, home:html('index').replace('{{folder}}',folder),
  entry:html('entry').replace('{{folder}}',folder.replaceAll('./transfer.svg','../transfer.svg')),
  guide:html('wechat')
}
fs.writeFileSync(dir+'_worker.js/templates.mjs', Object.entries(templates)
  .map(([k,v])=>'export const '+k+' = '+JSON.stringify(v)).join('\n'))
fs.copyFileSync('deploy/cloudflare/worker.mjs',dir+'_worker.js/index.js')
