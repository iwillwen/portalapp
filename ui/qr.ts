import { create } from 'qrcode'
export function draw(canvas: HTMLCanvasElement, text: string) {
  const m = create(text, { errorCorrectionLevel: 'M' }).modules
  const k = 8
  canvas.width = canvas.height = (m.size + 8) * k
  const c = canvas.getContext('2d')!
  c.fillStyle = 'white'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.fillStyle = '#10202d'
  for (let y = 0; y < m.size; y++)
    for (let x = 0; x < m.size; x++) if (m.get(y, x)) c.fillRect((x + 4) * k, (y + 4) * k, k, k)
}
