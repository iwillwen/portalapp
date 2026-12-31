const fs = require('node:fs')
const path = require('node:path')
const dir = path.join(__dirname, '../apps/web/assets')
const desktop = path.join(__dirname, '../apps/desktop/assets')
const { execFileSync }=require('node:child_process')
// The original stroke-to-diameter ratio is shared by all sizes.
const rings=fs.readFileSync(path.join(dir,'rings.svg'),'utf8').match(/<g [\s\S]+<\/g>/)[0]
const symbol=(x,y,scale)=>`<g transform="translate(${x} ${y}) scale(${scale})">${rings}</g>`
const icon=`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<rect width="1024" height="1024" rx="231" fill="white"/>
${symbol(13,37,.7)}
</svg>\n`
const wordmark=fs.readFileSync(path.join(dir,'wordmark.svg'),'utf8').match(/<path [^>]+\/>/)[0]
fs.writeFileSync(path.join(dir,'mark.svg'),`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 56" width="240" height="56">
${symbol(-4,-2,.044)}
${wordmark}
</svg>\n`)
fs.writeFileSync(path.join(dir,'icon.svg'),icon)
const render=(size,shape=icon)=>
  execFileSync('rsvg-convert',['-w',String(size)],{input:shape})
fs.writeFileSync(path.join(dir,'portal.png'),render(192,`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1300 1300" width="1300" height="1300">${symbol(-62,-28,1)}</svg>`))
for(const size of [192,512])fs.writeFileSync(path.join(dir,'portal-'+size+'.png'),render(size))
fs.writeFileSync(path.join(dir,'portal-maskable.png'),render(512,icon.replace('rx="231"','rx="0"').replace(symbol(13,37,.7),symbol(157,164,.5))))
// Approved native icon B. Keep the web icon and wordmark unchanged.
const nativeIcon=icon.replace(symbol(13,37,.7),symbol(120,139,768/1396))
const sizes=[16,24,32,48,64,128,256]
const header=Buffer.alloc(6+16*sizes.length)
header.writeUInt16LE(1,2)
header.writeUInt16LE(sizes.length,4)
let offset=header.length
const layers=sizes.map((size,i)=>{
  const data=render(size,nativeIcon)
  const pos=6+16*i
  header[pos]=header[pos+1]=size%256
  header.writeUInt16LE(1,pos+4)
  header.writeUInt16LE(32,pos+6)
  header.writeUInt32LE(data.length,pos+8)
  header.writeUInt32LE(offset,pos+12)
  offset+=data.length
  return data
})
fs.writeFileSync(path.join(desktop,'Portal.ico'),Buffer.concat([header,...layers]))
if(process.platform==='darwin'){
  const folder=path.join(__dirname,'../build/Portal.iconset')
  fs.mkdirSync(folder,{recursive:true})
  for(const size of [16,32,128,256,512])for(const factor of [1,2]){
    fs.writeFileSync(path.join(folder,`icon_${size}x${size}${factor===2?'@2x':''}.png`),render(size*factor,nativeIcon))
  }
  execFileSync('iconutil',['-c','icns',folder,'-o',path.join(desktop,'Portal.icns')])
}

const out=path.join(__dirname,'../dist/Logo')
fs.mkdirSync(out,{recursive:true})
fs.copyFileSync(path.join(dir,'rings.svg'),path.join(out,'Portal.svg'))
fs.copyFileSync(path.join(dir,'mark.svg'),path.join(out,'Portal-wordmark.svg'))
fs.writeFileSync(path.join(out,'Portal.png'),render(512,fs.readFileSync(path.join(dir,'rings.svg'))))
