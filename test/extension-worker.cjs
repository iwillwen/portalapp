const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const state = {}
let opens = 0
const event = () => ({addListener(fn){this.fire = fn}})
const chrome = {
  i18n:{getUILanguage:()=> 'zh-CN'},
  storage:{session:{
    get:async()=>({...state}),
    set:async obj=>Object.assign(state,obj),
    clear:async()=>{for(const key in state) delete state[key]}
  }},
  contextMenus:{onClicked:event()},
  action:{openPopup:async()=>{opens++}},
  runtime:{getURL:s=>'chrome-extension://test/'+s,onInstalled:event(),onMessage:event()},
  tabs:{onRemoved:event(),get:async id=>({id,windowId:5,url:'chrome-extension://test/popup.html?window=1'}),sendMessage:async()=>true,update:async()=>{}},
  windows:{create:async()=>({tabs:[{id:++opens}]}),update:async()=>{}}
}
const source = fs.readFileSync('apps/extension/entrypoints/background.js','utf8')
vm.runInNewContext(source.replace('export default ',''),{chrome,crypto,console,defineBackground:fn=>fn()})

chrome.contextMenus.onClicked.fire({menuItemId:'selection',selectionText:'Hello'})
chrome.contextMenus.onClicked.fire({menuItemId:'link',linkUrl:'https://example.org/'})
chrome.contextMenus.onClicked.fire({menuItemId:'link',linkUrl:'javascript:void(0)'})
setImmediate(()=>{
  assert.equal(opens,2)
  assert.equal(state.drafts.length,2)
  assert.equal(state.drafts[0].text,'Hello')
  assert.equal(state.drafts[1].text,'https://example.org/')
  console.log('Popup and menu queue passed')
})
