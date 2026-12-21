import { tr } from '../i18n'
import { $ } from '../shared/ui'
import { Pair } from './pair'
import { stop } from './host'
// Camera frames and photos stay on the device. Only follow validated Portal invitations.
;(() => {
  const dialog = $('scanner'),
    video = $('preview'),
    hint = $('scanHint')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  let generation = 0,
    timer: ReturnType<typeof setTimeout>,
    stream: MediaStream | null
  let decoder: typeof import('jsqr').default | undefined
  let detector: InstanceType<NonNullable<Window['BarcodeDetector']>> | null | undefined
  const current = (id: number) => dialog.open && generation === id
  function release() {
    generation++
    clearTimeout(timer)
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    video.srcObject = null
    canvas.width = canvas.height = 0
  }
  function close() {
    release()
    dialog.close()
  }
  function join(text: string) {
    let url
    try {
      url = new URL(text)
      const root = new URL('s/', location.href)
      const official = ['https://portalapp.link', 'https://portalapp.pages.dev']
      const trustedAlias = official.includes(root.origin) && official.includes(url.origin)
      const [offer, code, ...extra] = url.hash.slice(1).split('!')
      const local =
        url.protocol === 'http:' &&
        url.port &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) &&
        /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) &&
        url.pathname.startsWith('/s/') &&
        /^lan-[a-f0-9]{64}$/.test(offer)
      const native = local || Pair.unpack(offer, 'offer').native
      if (
        (!local && url.origin !== root.origin && !trustedAlias) ||
        url.username ||
        url.password ||
        url.search ||
        (!local && !url.pathname.startsWith(root.pathname)) ||
        !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(
          url.pathname.slice(local ? 3 : root.pathname.length),
        )
      )
        throw Error()
      if (
        extra.length ||
        (native ? code !== undefined : !code || !/^[A-Z2-9]{8}(?:[A-Z2-9]{4})?$/.test(code))
      )
        throw Error()
      if (code && code === $('code').textContent.replaceAll(' ', '')) {
        hint.textContent = tr('这是本机的二维码，请扫描另一台设备。')
        return
      }
    } catch {
      hint.textContent = tr('请使用本站生成的 Portal 连接二维码。')
      return
    }
    close()
    stop()
    location.assign(url.href)
  }
  // Alternate full preview and enlarged center crops for dense desktop invitations.
  // Never crop every frame: nearby codes may fill the entire preview.
  const passes = [[1, 1080], [0.42, 830], [1, 640], [0.6, 850], [1 / 3, 720]] as const
  async function read(source: CanvasImageSource, w: number, h: number, limit: number, id: number, crop = 1) {
    // Match the square object-fit:cover preview before scaling portrait frames.
    const width = source === video ? Math.min(w, h) * crop : w
    const height = source === video ? width : h
    const scale = Math.min(crop < 1 ? 2 : 1, limit / Math.max(width, height))
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    ctx.drawImage(
      source,
      (w - width) / 2,
      (h - height) / 2,
      width,
      height,
      0,
      0,
      canvas.width,
      canvas.height,
    )
    if (detector === undefined) {
      detector = null
      try {
        detector = new window.BarcodeDetector!({ formats: ['qr_code'] })
      } catch {}
    }
    if (detector) {
      let hit
      try {
        ;[hit] = await detector.detect(canvas)
      } catch {
        detector = null
      }
      if (!current(id)) return
      if (hit?.rawValue) return join(hit.rawValue)
    }
    decoder ??= (await import('jsqr')).default
    if (!current(id)) return
    const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
    // Restore local contrast on enlarged crops when focus softens adjacent modules.
    if (crop < 1) {
      const { data, width, height } = frame
      const green = new Uint8Array(width * height)
      for (let i = 0; i < green.length; i++) green[i] = data[4 * i + 1]
      const r = crop < 0.4 ? 2 : crop < 0.5 ? 3 : 2
      const gain = crop < 0.4 ? 2 : 1
      for (let i = width * r; i < green.length - width * r; i++) {
        if (i % width < r || i % width >= width - r) continue
        const edge = 4 * green[i] - green[i - r] - green[i + r] - green[i - width * r] - green[i + width * r]
        data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = green[i] + gain * edge
      }
    }
    const code = decoder(frame.data, frame.width, frame.height, { inversionAttempts: source === video ? 'dontInvert' : 'attemptBoth' })
    if (code) join(code.data)
    else if (source !== video) hint.textContent = tr('未识别到二维码，请选择更清晰的图片。')
  }
  async function camera() {
    release()
    const id = generation
    hint.textContent = tr('请允许相机访问，或从相册选择图片。')
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      if (!current(id)) {
        media.getTracks().forEach((t) => t.stop())
        return
      }
      stream = media
      const track = media.getVideoTracks()[0]
      const capabilities = track?.getCapabilities?.() as (MediaTrackCapabilities & { focusMode?: string[] }) | undefined
      if (capabilities?.focusMode?.includes('continuous')) {
        void track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {})
      }
      video.srcObject = media
      await video.play()
      if (!current(id)) return
      hint.textContent = tr('将对方的二维码放入框内')
      const opened = performance.now()
      let pass = 0
      let lastTime = -1
      async function frame() {
        if (!current(id)) return
        try {
          const start = performance.now()
          if (start - opened > 2200 && hint.textContent === tr('将对方的二维码放入框内')) {
            hint.textContent = tr('请将二维码对准中央，调整距离并保持清晰。')
          }
          if (video.readyState >= 2 && video.currentTime !== lastTime) {
            lastTime = video.currentTime
            const [crop, limit] = passes[pass++ % passes.length]
            await read(video, video.videoWidth, video.videoHeight, limit, id, crop)
          }
          if (current(id)) timer = setTimeout(frame, Math.max(24, 100 - (performance.now() - start)))
        } catch {
          if (current(id)) {
            release()
            hint.textContent = tr('无法识别画面，请尝试从相册选择。')
          }
        }
      }
      frame()
    } catch {
      if (current(id)) {
        release()
        hint.textContent = tr('相机不可用，请检查相机权限，或从相册选择图片。')
      }
    }
  }
  $('scanOpen').onclick = () => {
    dialog.showModal()
    camera()
  }
  $('scanClose').onclick = close
  dialog.onclose = () => {
    if (!dialog.open) release()
  }
  $('choosePhoto').onclick = () => $('scanPhoto').click()
  $('scanPhoto').onchange = async () => {
    const file = $('scanPhoto').files?.[0]
    $('scanPhoto').value = ''
    if (!file || !dialog.open) return
    release()
    const id = generation
    hint.textContent = tr('正在识别…')
    let image
    try {
      image = await createImageBitmap(file)
      await read(image, image.width, image.height, 1800, id)
    } catch {
      if (current(id)) hint.textContent = tr('图片无法识别，请选择二维码截图。')
    } finally {
      image?.close()
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && dialog.open) release()
    else if (dialog.open && !stream) camera()
  })
  window.addEventListener('pagehide', close)
})()
