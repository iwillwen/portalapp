import { create } from 'qrcode'
import { Exchange, Pair } from './pair'

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const normalize = (input: string) => input.replace(/[\s-]/g, '').toUpperCase()
export function parseInvite(input: string, base: URL) {
  if (!input.includes(':')) {
    const id = normalize(input)
    if (!/^[A-Z2-9]{8}$/.test(id)) throw Error('INVALID_ID')
    return { id }
  }
  const link = new URL(input)
  if (
    link.username ||
    link.password ||
    link.search ||
    link.origin !== base.origin ||
    !link.pathname.startsWith(new URL('s/', base).pathname) ||
    link.href.length > 2048
  )
    throw Error('INVALID_LINK')
  const [offer, id, extra] = link.hash.slice(1).split('!')
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/i.test(link.pathname.slice(new URL('s/', base).pathname.length)))
    throw Error('INVALID_LINK')
  if (Pair.unpack(offer, 'offer').native) {
    if (id !== undefined) throw Error('INVALID_LINK')
    return { native: true as const, offer, id: undefined }
  }
  if (extra !== undefined || !/^[A-Z2-9]{8}$/.test(id)) throw Error('INVALID_LINK')
  return { id, offer }
}

export async function register(
  offer: string,
  base: URL,
  open: (id: string) => ReturnType<typeof Exchange.open>,
) {
  for (let i = 0; i < 4; i++) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (v) => alphabet[v % 32]).join('')
    const mail = await open(id)
    const expiresAt = Date.now() + 300000
    try {
      await mail('create', offer)
    } catch (e) {
      if ((e as { status?: number }).status === 409) continue
      throw e
    }
    const link = new URL('s/Browser', base)
    link.hash = offer + '!' + id
    return {
      mail,
      invitation: {
        id,
        url: link.href,
        expiresAt,
        toQR(format: 'svg' = 'svg') {
          if (format !== 'svg') throw Error('UNSUPPORTED_FORMAT')
          const m = create(link.href, { errorCorrectionLevel: 'M' }).modules
          let path = ''
          for (let y = 0; y < m.size; y++)
            for (let x = 0; x < m.size; x++)
              if (m.get(y, x)) path += 'M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z'
          return (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
            (m.size + 8) +
            ' ' +
            (m.size + 8) +
            '"><rect width="100%" height="100%" fill="white"/><path d="' +
            path +
            '"/></svg>'
          )
        },
      },
    }
  }
  throw Error('ID_CONFLICT')
}
