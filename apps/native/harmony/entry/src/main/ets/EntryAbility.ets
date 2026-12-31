import { UIAbility, Want } from '@kit.AbilityKit'
import { window } from '@kit.ArkUI'
import { systemShare } from '@kit.ShareKit'
import { fileIo as fs } from '@kit.CoreFileKit'

export default class EntryAbility extends UIAbility {
  onCreate(want: Want): void { this.receive(want) }
  onNewWant(want: Want): void { this.receive(want) }
  onWindowStageCreate(stage: window.WindowStage): void { stage.loadContent('pages/Index') }

  async receive(want: Want) {
    if (want.action !== 'ohos.want.action.sendData') return
    AppStorage.setOrCreate('discover', false)
    try {
      const data = await systemShare.getSharedData(want)
      for (const item of data.getRecords()) {
        try {
          if (item.uri || item.content) await stageFile(this.context.filesDir, item.uri, item.content)
        } catch {
          AppStorage.setOrCreate('notice', '部分内容无法读取，已保留其他项目')
        }
      }
    } catch {
      AppStorage.setOrCreate('notice', '部分内容无法读取，请检查待发送列表')
    }
  }
}

export async function stageFile(root: string, uri?: string, content?: string) {
  const dir = root + '/out-' + Date.now() + '-' + Math.random().toString(36).slice(2)
  fs.mkdirSync(dir)
  const name = uri ? decodeURIComponent(uri.substring(uri.lastIndexOf('/') + 1)).replace(/[\\/]/g, '_') : '分享.txt'
  const path = dir + '/' + (name && name !== '.' && name !== '..' ? name : '附件')
  if (uri) {
    const src = fs.openSync(uri, fs.OpenMode.READ_ONLY)
    try { await fs.copyFile(src.fd, path) } finally { fs.closeSync(src) }
  } else {
    const dest = fs.openSync(path, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY)
    try { await fs.write(dest.fd, content ?? '') } finally { fs.closeSync(dest) }
  }
  const queue = AppStorage.get<string[]>('queue') ?? []
  AppStorage.setOrCreate('queue', queue.concat([path]))
}
