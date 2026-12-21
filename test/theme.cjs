const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const engine=process.env.WEBKIT?webkit:chromium
const base=process.argv[2]||'http://127.0.0.1:8788/'
;(async()=>{
  const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
  try{
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:390,height:840},isMobile:true,hasTouch:true,deviceScaleFactor:2})
    await require('./fixture.cjs')(page,base)
    await page.goto(base)
    await page.waitForFunction(()=>typeof openSink==='function')
    for(const colorScheme of ['light','dark']){
      await page.emulateMedia({colorScheme})
      const logo=await page.locator('.logo').screenshot()
      const colors=await page.evaluate(async bytes=>{
        const img=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}))
        const ctx=document.createElement('canvas').getContext('2d')
        ctx.canvas.width=img.width
        ctx.canvas.height=img.height
        ctx.drawImage(img,0,0)
        const pixels=ctx.getImageData(0,0,img.width,img.height).data
        const counts={white:0,ink:0,blue:0,orange:0}
        for(let i=0;i<pixels.length;i+=4){
          const [r,g,b]=pixels.subarray(i,i+3)
          if((i/4)%img.width>img.width*.27){
            if(r===255&&g===255&&b===255)counts.white++
            if(r===16&&g===32&&b===45)counts.ink++
          }else{
            if(b>230&&r<30)counts.blue++
            if(r>230&&b<30)counts.orange++
          }
        }
        return counts
      },Array.from(logo))
      assert.ok(colors[colorScheme==='dark'?'white':'ink']>300,JSON.stringify(colors))
      assert.ok(colors.blue>40&&colors.orange>40)
    }
    await page.evaluate(()=>{
      document.body.className='mobile'
      document.querySelector('#home').hidden=true
      document.querySelector('#ready').hidden=false
      renderFolder([{name:'This is a long filename for the test.bin',size:1234567,source:'computer',id:'test'}],()=>{})
      document.querySelector('.file button').hidden=true
    })
    for(const width of [320,360,390,430]){
      await page.setViewportSize({width,height:840})
      const sizes=await page.evaluate(()=>{
        const meter=document.querySelector('#folder .meter')
        return [[0,''],[7,'9.2 KB/s'],[55,'1023.9 MB/s'],[100,'1023.9 MB/s']].map(([bytes,rate])=>{
          showMeter(meter,{size:100,web:true,bytes,rate})
          const bar=meter.querySelector('progress').getBoundingClientRect()
          const label=meter.querySelector('small').getBoundingClientRect()
          return [bar.x,bar.width,bar.y,label.width<=bar.width+1,document.documentElement.scrollWidth<=innerWidth]
        })
      })
      assert.ok(sizes[0][1]>90)
      for(const s of sizes){
        assert.deepEqual(s,sizes[0])
        assert.ok(s[3]&&s[4])
      }
    }
    console.log('PASS',engine.name(),'light/dark logo pixels, fixed transfer bar at 320–430px')
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,420));process.exitCode=1})
