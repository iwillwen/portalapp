const fs = require('node:fs')
const dir = 'build/cloudflare-pages/'
fs.rmSync(dir, {recursive:true, force:true})
fs.mkdirSync(dir+'_worker.js', {recursive:true})
const assets = 'language.js portal.png style.css mark.svg transfer.svg cli.js lan.js parallel.js phone.js ui.js pair.js save.js scan.js decoder.js qr.js desk.js entry.js'.split(' ')
for (const name of assets) fs.copyFileSync('ui/'+name, dir+name)
const html = name => fs.readFileSync('ui/'+name+'.html','utf8')
const folder = html('folder')
const catalog = require('../ui/locales.json')
assets.push('i18n.js')
fs.writeFileSync(dir+'i18n.js','const catalog='+JSON.stringify(catalog)+';\n'+fs.readFileSync('ui/i18n.js','utf8'))
const release = require('../deploy/cloudflare/release.json')
const checksums = []
const {createElement}=require('react')
const {renderToStaticMarkup}=require('react-dom/server')
const {ArrowDown,Copy}=require('lucide-react')
const arrow=renderToStaticMarkup(createElement(ArrowDown,{size:18,'aria-hidden':true}))
let download = html('download').replaceAll('{{arrowDown}}',arrow)
for(const platform of ['mac','win']){
  const name=release[platform]
  const file=fs.readFileSync('dist/'+name)
  const hash=require('node:crypto').createHash('sha256').update(file).digest('hex')
  if(hash!==release.sha256[name]) throw Error('Unexpected release checksum for '+name)
  checksums.push(hash+'  '+name)
  assets.push(name)
  fs.writeFileSync(dir+name,file)
  download=download.replace('{{'+platform+'Version}}',name.split('-')[1]).replace('{{'+platform+'}}',name).replace('{{'+platform+'Size}}',(file.length/1048576).toFixed(1)+' MiB')
}
assets.push('SHA256SUMS.txt')
fs.writeFileSync(dir+'SHA256SUMS.txt',checksums.join('\n')+'\n')
const guides=['en','zh-CN','zh-TW','ja','ko','de','fr','ru'].map((code,i)=>{
  let page=html('wechat').replace('lang="zh-CN"','lang="'+code+'"')
  if(code!=='zh-CN') for(const key of Object.keys(catalog).sort((a,b)=>b.length-a.length)){
    if(page.includes(key))page=page.replaceAll(key,catalog[key][i===0?0:i-1])
  }
  return page
})
const index=html('index')
const diagram=index.slice(index.indexOf('<svg class="diagram"'),index.indexOf('</defs>')+7)
const agent=index.match(/<g hidden id="agentScene">[\s\S]*?<\/svg>/)[0].replace('<g hidden','<g')
const cli=html('cli').replace('{{cliVersion}}',require('../npm/package.json').version).replace('{{scene}}',diagram+agent)
  .replaceAll('{{copy}}',renderToStaticMarkup(createElement(Copy,{size:18,'aria-hidden':true})))
const templates = {
  cli,
  assets, home:index.replace('{{folder}}',folder),
  entry:html('entry').replace('{{folder}}',folder.replaceAll('./transfer.svg','../transfer.svg')),
  guides,download
}
fs.writeFileSync(dir+'_worker.js/templates.mjs', Object.entries(templates)
  .map(([k,v])=>'export const '+k+' = '+JSON.stringify(v)).join('\n'))
fs.copyFileSync('deploy/cloudflare/worker.mjs',dir+'_worker.js/index.js')
