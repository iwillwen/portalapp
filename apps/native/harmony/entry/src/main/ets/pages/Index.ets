import { i18n } from '@kit.LocalizationKit'
import { util } from '@kit.ArkTS'
import { scanBarcode, detectBarcode } from '@kit.ScanKit'
import { accessibility } from '@kit.AccessibilityKit'
import { picker, fileIo as fs } from '@kit.CoreFileKit'
import { call } from 'libbridge.so'
import { stageFile } from '../EntryAbility'

interface Item {
  id: string
  name: string
  source?: string
  size?: number
  done?: boolean
  failed?: boolean
  saved?: string
}
interface Snapshot {
  invite?: string
  id?: string
  name?: string
  peer?: string
  phase?: string
  outgoing?: boolean
  code?: string
  error?: string
  notice?: string
  dialError?: string
  downloading?: boolean
  peers?: Item[]
  files?: Item[]
}
interface Request {
  op: string
  suffix?: string
  root?: string
  enabled?: boolean
  url?: string
  id?: string
  peer?: string
  paths?: string[]
  file?: string
  files?: string[]
}

PersistentStorage.persistProp('portalLanguage', 'system')
@Entry
@Component
struct Index {
  @StorageLink('portalLanguage') language:string='system'
  private catalog:Record<string,string[]> = {}
  private l(key:string):string {
    const lang = this.language === 'system' ? i18n.System.getSystemLanguage() : this.language
    const idx = !lang.startsWith('zh') ? 0 : (/Hant|TW|HK|MO/.test(lang) ? 1 : 2)
    const values = this.catalog[key]
    return values ? (values[idx] ?? key) : key
  }
  @State view: Snapshot = {}
  @StorageLink('queue') queue: string[] = []
  @StorageLink('discover') @Watch('changeTab') discover: boolean = false
  @StorageLink('notice') notice: string = ''
  @State expanded: boolean = false
  private seen: Map<string,string> = new Map()
  private details(file: Item): string {
    const size = file.size ?? 0
    const amount = size < 1024 ? size + ' B' : size < 1048576 ? (size/1024).toFixed(1) + ' KB' : (size/1048576).toFixed(1) + ' MB'
    const status = file.saved ? this.l('接收 · 已保存') : file.failed ? this.l('接收失败') : file.source === 'remote' ? this.l('接收 · 待接收') : file.done ? this.l('发送 · 已传完') : this.l('发送 · 已共享')
    return status + ' · ' + this.seen.get(file.id) + ' · ' + amount
  }
  private timer: number = -1
  private root: string = this.getUIContext().getHostContext()!.filesDir

  request(command: Request): boolean {
    const next = JSON.parse(call(JSON.stringify(command))) as Snapshot
    if (next.error) {
      this.notice = next.error
      return false
    }
    if (next.id !== this.view.id || next.phase !== 'ready') this.seen.clear()
    if (next.phase === 'ready' && this.view.phase !== 'ready') this.notice = ''
    for (const file of next.files ?? []) {
      if (!this.seen.has(file.id)) {
        const now = new Date()
        this.seen.set(file.id, String(now.getHours()).padStart(2,'0') + ':' + String(now.getMinutes()).padStart(2,'0'))
      }
    }
    if (next.phase !== this.view.phase) this.motion(()=>{this.view=next;this.settingsOpen=false;this.editing=false;this.detail='设置'})
    else this.view = next
    if (next.notice || next.dialError) this.notice = next.notice ?? next.dialError ?? ''
    return true
  }

  aboutToAppear() {
    const bytes=this.getUIContext().getHostContext()!.resourceManager.getRawFileContentSync('portal-strings.json')
    this.catalog=JSON.parse(util.TextDecoder.create('utf-8').decodeToString(bytes)) as Record<string,string[]>

    this.request({ op: 'start', root: this.root })
    this.changeTab()
    this.timer = setInterval(() => { this.request({ op: 'view' }) }, 500)
  }

  @State settingsOpen: boolean = false
  @State suffix: string = ''
  onBackPress(): boolean {
    if (!this.settingsOpen) return false
    this.back()
    return true
  }
  aboutToDisappear() {
    clearInterval(this.timer)
    this.request({ op: 'discover', enabled: false })
  }

  changeTab() {
    this.request({ op: 'discover', enabled: this.discover })
  }

  async scan() {
    try {
      const result = await scanBarcode.startScan()
      this.request({ op: 'scan', url: result.originalValue })
    } catch {
      this.notice = this.l('未完成扫码')
    }
  }

  async pick() {
    try {
      const selected = await new picker.DocumentViewPicker().select()
      for (const uri of selected) await stageFile(this.root, uri)
    } catch {
      this.notice = this.l('未完成添加，请检查待发送列表')
    }
  }

  send(id: string | undefined, paths: string[]) {
    if (id && id === this.view.id && this.view.phase === 'ready' &&
      JSON.stringify(paths) === JSON.stringify(this.queue)) {
      if (this.request({ op: 'share', id: id, paths: paths })) this.queue = []
    } else this.notice = this.l('连接或文件已变化，请重新确认')
  }

  async fromImage() {
    try {
      const options = new picker.PhotoSelectOptions()
      options.MIMEType = picker.PhotoViewMIMETypes.IMAGE_TYPE
      options.maxSelectNumber = 1
      const result = await new picker.PhotoViewPicker().select(options)
      if (!result.photoUris.length) return
      const codes = await detectBarcode.decode({ uri: result.photoUris[0] })
      if (!codes.length) this.notice = this.l('图片中没有二维码')
      else this.request({ op: 'scan', url: codes[0].originalValue })
    } catch {
      this.notice = this.l('未能识别二维码，请换一张图片')
    }
  }

  offered(): Item[] {
    return (this.view.files ?? []).filter((item: Item) => item.source === 'remote' && !item.saved)
  }

  @Builder
  action(label: string, symbol: Resource, perform: () => void, enabled: boolean = true) {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 9 }) {
        Image(symbol).width(21).height(21)
        Text(label).fontSize(17).fontWeight(FontWeight.Medium).fontColor(Color.White)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).constraintSize({ maxWidth: '86%' })
      }
    }.width('100%').height(54).borderRadius(18).backgroundColor('#0865E8').enabled(enabled)
      .accessibilityText(label).onClick(perform)
  }

  @Builder
  tab(label: string, icon: Resource, nearby: boolean) {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 7 }) {
        Image(icon).height(18).width(18)
        Text(label).fontSize(16).fontWeight(this.discover === nearby ? FontWeight.Bold : FontWeight.Medium)
          .fontColor(this.discover === nearby ? $r('app.color.ink') : $r('app.color.detail'))
      }
    }.layoutWeight(1).height(41).borderRadius(11)
      .backgroundColor(this.discover === nearby ? $r('app.color.background') : Color.Transparent)
      .accessibilityText(label).onClick(() => { this.motion(()=>{this.discover = nearby}) })
  }

  @Builder
  home() {
    Row() {
      this.tab(this.l('扫码'), $r('app.media.ic_scan'), false)
      this.tab(this.l('发现'), $r('app.media.ic_nearby'), true)
    }.width('100%').padding(3).backgroundColor($r('app.color.track')).borderRadius(14).margin({ top: 22 })
    if (this.discover) {
      Text(this.l('附近的设备')).fontSize(21).fontWeight(FontWeight.Bold).fontColor($r('app.color.ink'))
        .width('100%').margin({ top: 32 })
      if (!this.view.peers?.length) {
        LoadingProgress().width(36).height(36).margin({ top: 56 })
        Text(this.l('正在查找同一网络的设备…')).fontColor($r('app.color.detail')).margin({ top: 14 })
      }
      ForEach(this.view.peers ?? [], (peer: Item) => {
        Row({ space: 14 }) {
          Image($r('app.media.ic_device')).width(30).height(30)
          Text(peer.name).layoutWeight(1).fontWeight(FontWeight.Medium).fontColor($r('app.color.ink'))
          Text(this.l('连接')).fontColor($r('app.color.brand'))
        }.width('100%').height(74).onClick(() => { this.request({ op: 'connect', peer: peer.id }) })
      }, (peer: Item) => peer.id)
    } else {
      Text(this.view.name ?? 'Portal').fontSize(26).fontWeight(FontWeight.Bold).fontColor($r('app.color.ink'))
        .margin({ top: this.queue.length ? 20 : 38 })
      Text(this.view.invite ? this.l('等待对方扫码') : this.l('正在创建邀请…')).fontSize(16)
        .fontColor($r('app.color.detail')).margin({ top: 8, bottom: 12 })
      Stack() {
        if (this.view.invite) {
          QRCode(this.view.invite).width('100%').aspectRatio(1).padding(18)
            .color(Color.Black).backgroundColor(Color.White)
          Image($r('app.media.rings')).width(36).height(36).padding(3).backgroundColor(Color.White).borderRadius(6)
        } else {
          LoadingProgress().width(32).height(32)
        }
      }.width('100%').constraintSize({ maxWidth: this.queue.length ? 252 : 286 }).aspectRatio(1)
        .borderRadius(16).clip(true).accessibilityText(this.l('本机配对二维码'))
      Button({ type: ButtonType.Normal }) {
        Row({ space: 8 }) {
          Image($r('app.media.ic_photo')).width(18).height(18)
          Text(this.l('从图片识别')).fontSize(15).fontColor($r('app.color.brand'))
        }
      }.backgroundColor(Color.Transparent).height(46).margin({ bottom: 20 }).onClick(() => { this.fromImage() })
      this.action(this.l('扫一扫'), $r('app.media.ic_white_scan'), () => { this.scan() })
    }
  }

  @Builder
  fileRow(name: string, subtitle: string, control: string, perform: () => void) {
    Row({ space: 14 }) {
      Text(name.split('.').pop()?.toUpperCase().slice(0, 4) ?? 'FILE').fontSize(12)
        .fontWeight(FontWeight.Bold).fontColor($r('app.color.brand')).textAlign(TextAlign.Center)
        .width(50).height(54).backgroundColor($r('app.color.tint')).borderRadius(13)
      Column({ space: 6 }) {
        Text(name).fontSize(16).fontWeight(FontWeight.Medium).fontColor($r('app.color.ink'))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(subtitle).fontSize(13).fontColor($r('app.color.detail'))
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      if (control) {
        Button(control === this.l('接收') ? '↓' : control === this.l('重试') ? '↻' : '−').width(44).height(44).fontSize(24)
          .fontColor($r('app.color.brand')).backgroundColor($r('app.color.tint'))
          .accessibilityText(control + name).onClick(perform)
      }
    }.width('100%').height(80)
  }

  @Builder
  connected() {
    if (this.view.phase === 'ready' && (this.queue.length || this.offered().length)) {
      Text(this.queue.length ? this.l('待发送') : this.l('收到文件')).width('100%').fontSize(30).fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.ink')).margin({ top: 26 })
    }
    Row({ space: 16 }) {
      Image($r('app.media.ic_device')).width(34).height(34)
      Column({ space: 5 }) {
        Text(this.view.peer ?? (this.view.phase === 'ready' ? this.l('已连接设备') : this.l('正在连接'))).fontWeight(FontWeight.Bold).fontSize(18).fontColor($r('app.color.ink'))
        Row({ space: 6 }) {
          Circle().width(8).height(8).fill(this.view.phase === 'ready' ? '#15936B' : '#FF852A')
          Text(this.view.phase === 'ready' ? this.l('已连接') : this.l('等待确认')).fontSize(14).fontColor($r('app.color.detail'))
        }
      }.alignItems(HorizontalAlign.Start)
    }.width('100%').height(82).padding({ left: 20, right: 16 }).backgroundColor($r('app.color.tint'))
      .borderRadius(20).margin({ top: 24, bottom: 22 })
    if (this.view.phase === 'pending') {
      Text(this.l('核对两台设备的连接码')).fontColor($r('app.color.detail')).margin({ top: 50 })
      Row({space:10}) {
        ForEach((this.view.code?.length === 4 ? this.view.code : '····').split(''), (digit:string,index:number) => {
          Text(digit).fontSize(34).fontWeight(FontWeight.Bold).textAlign(TextAlign.Center)
            .width(54).height(68).borderRadius(14).maxFontScale(1.3)
            .fontColor(index < 2 ? $r('app.color.blue_fg') : $r('app.color.orange_fg'))
            .backgroundColor(index < 2 ? $r('app.color.blue_bg') : $r('app.color.orange_bg'))
        }, (digit:string,index:number) => String(index)+digit)
      }.margin({top:24,bottom:24}).accessibilityGroup(true).accessibilityText(this.l('连接码 ') + (this.view.code ?? '').split('').join(' '))
      if (!this.view.outgoing) {
        this.action(this.l('允许连接'), $r('app.media.ic_white_device'), () => {
          this.request({ op: 'approve', id: this.view.id })
        }, this.view.code?.length === 4)
      } else { Text(this.l('等待对方允许连接')).fontColor($r('app.color.detail')) }
    } else if (this.view.phase === 'ready') {
      if (!this.queue.length && !this.view.files?.length) {
        Stack() {
          Circle().width(152).height(152).fill($r('app.color.tint'))
          Circle().width(112).height(112).fill('#120865E8')
          Image($r('app.media.ic_transfer')).width(49).height(49)
        }.margin({ top: 62, bottom: 32 })
        Text(this.l('可以互传文件了')).fontSize(25).fontWeight(FontWeight.Bold).fontColor($r('app.color.ink'))
        Text(this.l('对方发来的文件会显示在这里')).fontSize(15).fontColor($r('app.color.detail'))
          .margin({ top: 12, bottom: 96 })
      }
      if (!this.queue.length && !this.offered().length) {
        this.action(this.l('添加文件'), $r('app.media.ic_white_add'), () => { this.pick() })
      }
      if (this.view.files?.length) {
        Text(this.l('本次传输')).width('100%').fontSize(18).fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.ink')).margin({ top: 20 })
      }
      ForEach(this.view.files ?? [], (file: Item) => {
        this.fileRow(file.name, this.details(file),
          file.source === 'remote' && !file.saved ? (file.failed ? this.l('重试') : this.l('接收')) : '', () => {
            this.request({ op: 'download', id: this.view.id, file: file.id })
          })
      }, (file: Item) => file.id + (file.saved ?? '') + String(file.done) + String(file.failed))
      if (this.offered().length) {
        Blank().height(32)
        this.action(this.view.downloading ? this.l('接收中…') : this.l('全部接收'), $r('app.media.ic_white_receive'), () => {
          this.request({ op: 'downloadAll', id: this.view.id, files: this.offered().map((f: Item) => f.id) })
        }, !this.view.downloading)
      }
    }
  }

  @Builder
  sendButton(id: string | undefined, peer: string, paths: string[]) {
    this.action(this.l('发送给') + peer, $r('app.media.ic_white_send'), () => { this.send(id, paths) })
  }

  @State detail: string = '设置'
  @State editing: boolean = false
  @State cleaned: string = ''
  private motion(change: () => void) {
    let reduce = false
    try { reduce = accessibility.isAnimationReduceEnabledSync() } catch {}
    if (reduce) change()
    else this.getUIContext().animateTo({duration:210,curve:Curve.EaseOut},change)
  }
  private back() {
    this.motion(() => {
      if (this.editing) this.editing = false
      else if (this.detail !== '设置') this.detail = '设置'
      else this.settingsOpen = false
    })
  }
  private focusNameOnLayout: boolean = false
  private editName() {
    this.suffix = (this.view.name ?? '').substring(7)
    this.focusNameOnLayout = true
    this.editing = true
  }
  private focusName() {
    // The conditional TextInput is not mounted in editName (ArkUI 150003).
    if (!this.focusNameOnLayout || !this.editing || !this.settingsOpen) return
    this.focusNameOnLayout = false
    try {
      this.getUIContext().getFocusController().requestFocus('portalSuffix')
    } catch {
      // Losing focus during back navigation must not terminate the ability.
      // The input stays editable by touch if focus was denied.
    }
  }
  private validName(): boolean { return /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,30}[a-zA-Z0-9])?$/.test(this.suffix) }
  private saveName(reset:boolean) {
    if ((reset || this.validName()) && this.request({op:'rename',suffix:reset ? '' : this.suffix})) this.editing=false
  }
  private cleanCache() {
    this.getUIContext().showAlertDialog({
      title:this.l('清理发送缓存？'),message:this.l('待发送和已接收的文件都会保留。'),
      primaryButton:{value:this.l('取消'),action:()=>{}},
      secondaryButton:{value:this.l('清理'),action:()=>{
        try {
          for (const name of fs.listFileSync(this.root)) {
            const dir = this.root + '/' + name
            if (/^out-[0-9]+-0\.[0-9]+$/.test(name) && !this.queue.some((path:string)=>path.startsWith(dir+'/')) &&
              Date.now()-Number(name.split('-')[1])>86400000) fs.rmdirSync(dir)
          }
          this.cleaned = this.l('已清理过期缓存')
        } catch {this.cleaned=this.l('部分缓存无法清理')}
      }}
    })
  }
  @Builder
  option(label:string, icon: Resource) {
    Row({space:14}) {
      SymbolGlyph(icon).fontSize(22).fontColor([$r('app.color.ink')])
      Text(this.l(label)).fontSize(17).fontColor($r('app.color.ink'))
      Blank()
      if (label === '关于 Portal') {Text('0.1.0').fontSize(14).fontColor($r('app.color.detail'))}
      SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(16).fontColor([$r('app.color.detail')])
    }.width('100%').height(62).onClick(()=>this.motion(()=>{this.editing=false;this.detail=label}))
  }
  @Builder
  settingsPanel() {
    Column() {
      Row() {
        Button({type:ButtonType.Circle}) {SymbolGlyph($r('sys.symbol.chevron_left')).fontSize(23).fontColor([$r('app.color.ink')])}
          .width(44).height(44).backgroundColor(Color.Transparent).accessibilityText(this.l('返回')).onClick(()=>this.back())
        Text(this.l(this.detail)).fontSize(19).fontWeight(FontWeight.Bold).fontColor($r('app.color.ink')).layoutWeight(1).textAlign(TextAlign.Center)
        Blank().width(44)
      }.width('100%').height(54)
      if (this.detail === '设置') {
        Column() {
          Image($r('app.media.rings')).width(76).height(76).margin({top:30,bottom:16})
          if (this.editing) {
            Row() {
              Text('Portal-').fontColor($r('app.color.ink'))
              TextInput({text:this.suffix}).id('portalSuffix').onAreaChange(()=>this.focusName()).layoutWeight(1).enterKeyType(EnterKeyType.Done)
                .onChange((value:string)=>{this.suffix=value}).onSubmit(()=>this.saveName(false))
            }.width('100%')
            if (!this.validName()) {Text(this.l('限 1–32 位英文字母、数字或中间连字符')).fontSize(13).fontColor(Color.Red)}
            Row() {
              Button(this.l('恢复默认')).backgroundColor(Color.Transparent).fontColor($r('app.color.brand')).onClick(()=>this.saveName(true))
              Blank()
              Button(this.l('取消')).backgroundColor(Color.Transparent).fontColor($r('app.color.brand')).onClick(()=>{this.editing=false})
              Button(this.l('保存')).backgroundColor(Color.Transparent).fontColor($r('app.color.brand')).enabled(this.validName()).onClick(()=>this.saveName(false))
            }.width('100%')
          } else {
            Column() {
              Text(this.view.name ?? 'Portal').fontColor($r('app.color.ink')).fontSize(24).fontWeight(FontWeight.Bold).maxLines(2).textAlign(TextAlign.Center)
              Row({space:6}) {
                SymbolGlyph($r('sys.symbol.square_and_pencil')).fontSize(16).fontColor([$r('app.color.brand')])
                Text(this.l('编辑设备名称')).fontColor($r('app.color.brand')).fontSize(15)
              }.height(44)
            }.onClick(()=>this.editName())
          }
          Divider().margin({top:22,bottom:10})
          this.option('语言',$r('sys.symbol.gearshape'))
          this.option('隐私与权限',$r('sys.symbol.lock'))
          this.option('传输记录',$r('sys.symbol.clock'))
          Divider().margin({top:10})
          this.option('关于 Portal',$r('sys.symbol.info_circle'))
        }.width('100%').transition(TransitionEffect.OPACITY.combine(TransitionEffect.translate({x:-28})))
      } else {
        Column({space:18}) {
          if (this.detail === '语言') {
            ForEach(['system','zh-CN','zh-TW','en'],(code:string,index:number)=>{
              Row() {
                Text([this.l('跟随系统'),'简体中文','繁體中文','English'][index]).fontColor($r('app.color.ink'))
                Blank()
                if (this.language===code) {SymbolGlyph($r('sys.symbol.checkmark')).fontSize(20).fontColor([$r('app.color.brand')])}
              }.height(48).width('100%').onClick(()=>{this.language=code})
            })
          } else if (this.detail === '隐私与权限') {
            Text(this.l('POLICY')).fontColor($r('app.color.ink')).fontSize(16).lineHeight(25)
          } else if (this.detail === '传输记录') {
            Text(this.l('断开后自动清空传输列表。清理将移除超过一天的闲置发送缓存，保留待发和已接收文件。')).fontColor($r('app.color.ink'))
            Button(this.l('清理发送缓存')).onClick(()=>this.cleanCache())
            Text(this.cleaned).fontColor($r('app.color.detail'))
          } else {
            Image($r('app.media.rings')).width(76).height(76)
            Text('Portal 0.1.0').fontColor($r('app.color.ink')).fontSize(22)
          }
        }.margin({top:22}).transition(TransitionEffect.OPACITY.combine(TransitionEffect.translate({x:38})))
      }
    }.width('100%').transition(TransitionEffect.OPACITY.combine(TransitionEffect.translate({x:42})))
  }
  build() {
    Scroll() {
      Column() {
        if (this.settingsOpen && this.view.phase === 'idle') {
          this.settingsPanel()
        } else {
        Row({ space: 9 }) {
          Image($r('app.media.mark')).width(136).height(32).objectFit(ImageFit.Contain).accessibilityText('Portal')
          Blank()
          if (this.view.phase === 'idle') {
            Button({type:ButtonType.Circle}) {
              SymbolGlyph($r('sys.symbol.gearshape')).fontSize(24).fontColor([$r('app.color.ink')])
            }.width(46).height(46).accessibilityText(this.l('设置')).backgroundColor(Color.Transparent)
              .onClick(()=>this.motion(()=>{this.settingsOpen=true}))
          }
          if (this.view.phase && this.view.phase !== 'idle') {
            Button(this.view.phase === 'ready' ? this.l('断开') : (this.view.phase === 'pending' && !this.view.outgoing ? this.l('拒绝') : this.l('取消'))).fontColor($r('app.color.detail'))
              .backgroundColor(Color.Transparent).onClick(() => { this.request({ op: 'end', id: this.view.id }) })
          }
        }.width('100%').height(44)
        if (this.notice) {
          Text(this.l(this.notice)).fontColor($r('app.color.detail')).onClick(() => { this.notice = '' })
        }
        if (!this.view.phase || this.view.phase === 'idle') {
          if (this.queue.length) {
            Button(this.l('待发送 · ') + this.queue.length + this.l(' 项    ') + (this.expanded ? this.l('收起') : this.l('查看')))
              .fontColor($r('app.color.brand')).backgroundColor($r('app.color.tint')).width('100%')
              .onClick(() => { this.expanded = !this.expanded })
            if (this.expanded) {
              ForEach(this.queue, (path: string) => {
                this.fileRow(path.substring(path.lastIndexOf('/') + 1), this.l('待发送'), this.l('移除'), () => {
                  this.queue = this.queue.filter(p => p !== path)
                })
              }, (path: string) => path)
            }
          }
          this.home()
        } else { this.connected() }
        if (this.queue.length > 0 && this.view.phase === 'ready') {
          Text(this.queue.length + this.l(' 个文件')).width('100%').fontSize(18).fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.ink')).margin({ top: 12 })
          ForEach(this.queue, (path: string) => {
            this.fileRow(path.substring(path.lastIndexOf('/') + 1), this.l('待发送'), this.l('移除'), () => {
              this.queue = this.queue.filter(p => p !== path)
            })
          }, (path: string) => path)
          Blank().height(32)
          this.sendButton(this.view.id, this.view.peer ?? this.l('已连接设备'), this.queue.slice())
        }
        if (this.view.phase === 'idle' || (this.view.phase === 'ready' && (this.queue.length || this.offered().length))) {
          Button({ type: ButtonType.Normal }) {
            Row({ space: 6 }) {
              Image($r('app.media.ic_add')).width(20).height(20)
              Text(this.l('添加文件')).fontSize(16).fontColor($r('app.color.brand'))
            }
          }.backgroundColor(Color.Transparent).height(48).margin({ top: 10 }).onClick(() => { this.pick() })
        }
        }
      }.padding({ left: 23, right: 23, top: 14, bottom: 30 }).constraintSize({ maxWidth: 500 }).width('100%')
    }.height('100%').width('100%').align(Alignment.Top).backgroundColor($r('app.color.background'))
  }
}
