const esbuild=require('esbuild')
const fs=require('node:fs')
const contents=`const {create}=require('qrcode/lib/core/qrcode')
 exports.draw=(canvas,text)=>{
  const m=create(text,{errorCorrectionLevel:'M'}).modules
  const k=8
  canvas.width=canvas.height=(m.size+8)*k
  const c=canvas.getContext('2d')
  c.fillStyle='white';c.fillRect(0,0,canvas.width,canvas.height)
  c.fillStyle='#10202d'
  for(let y=0;y<m.size;y++)for(let x=0;x<m.size;x++)if(m.get(y,x))c.fillRect((x+4)*k,(y+4)*k,k,k)
 }`
const license=['qrcode/license','dijkstrajs/LICENSE.md']
  .map(path=>fs.readFileSync('node_modules/'+path,'utf8')).join('\n')
esbuild.buildSync({stdin:{contents,resolveDir:process.cwd()},outfile:'ui/qr.js',
  banner:{js:'/*!\n'+license+'\n*/'},bundle:true,minify:true,globalName:'PortalQR'})
// Load the local decoder only when a user opens the scanner.
esbuild.buildSync({stdin:{contents:"import decode from 'jsqr';export default decode",resolveDir:process.cwd()},
  outfile:'ui/decoder.js',format:'esm',bundle:true,minify:true,
  banner:{js:'/*!\n'+fs.readFileSync('node_modules/jsqr/LICENSE','utf8')+'\n*/'}})

// Load the language menu separately from the pairing scripts.
const notices=['ui/components/LICENSE-shadcn',...['react','react-dom','lucide-react','@radix-ui/react-dropdown-menu']
  .map(pkg=>'node_modules/'+pkg+'/LICENSE')].map(file=>fs.readFileSync(file,'utf8')).join('\n')
esbuild.buildSync({entryPoints:['ui/components/language.jsx'],outfile:'ui/language.js',
  jsx:'automatic',format:'esm',bundle:true,minify:true,legalComments:'inline',
  banner:{js:'/*!\n'+notices+'\n*/'}})
