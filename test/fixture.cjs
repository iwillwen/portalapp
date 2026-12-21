// Compile the same UI into memory with isolated unit-test hooks. Production
// builds never expose transfer state or allow a page to replace its channel.
module.exports=async(context,base)=>{
  const {build}=await import('vite')
  const {output}=await build({
    logLevel:'error',
    build:{write:false},
    plugins:[{
      name:'portal-test-hooks',enforce:'pre',
      transform(code,id){
        if(id.endsWith('/apps/web/src/main.tsx'))return code.replace("import('./pairing/scan')","import('./transfer/session')")
        if(id.endsWith('/apps/web/src/transfer/save.ts'))return code+'\nexport {cleanupReady}'
        if(id.endsWith('/apps/web/src/transfer/session.ts'))return code+`
          import {cleanupReady} from './save'
          import {maxBufferedRanges} from './parallel'
          import {framesPerRange} from '@sdk/ranges'
          Object.assign(window,{cleanupReady,openSink,showMeter,renderFolder,rangeSize,payloadSize,
            maxBufferedRanges,framesPerRange,rangeReceive,canBufferRanges,webDownload})
          Object.defineProperties(window,{
            channel:{set(value){channel=value}},
            downloadJob:{get(){return downloadJob},set(value){downloadJob=value}}
          })
        `
      }
    }]
  })
  const files=new Map(output.map(item=>[item.fileName,item]))
  const url=new URL(base)
  await context.route(url.href+'**',route=>{
    const file=files.get(route.request().url().slice(url.href.length)||'index.html')
    if(!file)return route.abort()
    const ext=file.fileName.split('.').pop()
    const mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png'}
    return route.fulfill({contentType:mime[ext]||'text/plain',body:file.code||file.source})
  })
}
