// Shared address space includes Tailscale IPv4. It does not prove tailnet membership.
export function privateIPv4(ip: string) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) &&
    ip.split('.').length === 4 &&
    ip.split('.').every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255 && String(Number(p)) === p)
}

// Only literal global unicast and ULA hosts. No scope IDs, IPv4 mappings,
// loopback, link-local or multicast destinations in remote ICE descriptions.
export function iceIPv6(ip: string) {
  if (!/^(?:[23][a-f0-9]{3}|f[cd][a-f0-9]{2}):[a-f0-9:]{1,34}$/i.test(ip)) return false
  const parts = ip.split('::')
  const groups = parts.flatMap(part => part ? part.split(':') : [])
  return parts.length <= 2 && (parts.length === 2 ? groups.length < 8 : groups.length === 8) &&
    groups.every(group => /^[a-f0-9]{1,4}$/i.test(group))
}

// A public IPv4 address is accepted only as a UDP STUN mapping, never
// as a native HTTP destination or a host candidate.
function mappedAddress(ip: string) {
  if (ip.startsWith('100.') && privateIPv4(ip)) return ip !== '100.100.100.100'
  if (iceIPv6(ip)) return /^[23]/.test(ip)
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) || privateIPv4(ip)) return false
  const [a,b,c] = ip.split('.').map(Number)
  return ip.split('.').every(x => +x <= 255 && String(+x) === x) &&
    a > 0 && a < 224 && a !== 127 && !(a === 169 && b === 254) &&
    !(a === 192 && b === 0 && c === 0) && !(a === 198 && (b === 18 || b === 19))
}

// A compact, fixed-format description for a single ordered data channel.
// No arbitrary SDP, URLs, relays or user-supplied ICE servers.
export const Pair = (() => {
  const validPort = (p: string) => /^[1-9]\d{0,4}$/.test(p) && +p <= 65535
  function address(s: string, web: boolean) {
    if (web && /^[a-z0-9-]{1,63}\.local$/i.test(s)) return true
    return privateIPv4(s) || (web && iceIPv6(s))
  }
  function pack(sdp: string, candidates: boolean) {
    const lines = sdp.split(/\r?\n/)
    const field = (k: string) => lines.find((l) => l.startsWith(k))!.slice(k.length)
    const auth = [
      field('a=ice-ufrag:'),
      field('a=ice-pwd:'),
      field('a=fingerprint:sha-256 ').replaceAll(':', ''),
      field('a=setup:'),
    ]
    if (candidates) {
      const eligible = lines
        .filter((l) => l.startsWith('a=candidate:'))
        .map((l) => l.split(/\s+/))
        .filter((f) => f[2]?.toLowerCase() === 'udp' && f[6] === 'typ' && validPort(f[5]) &&
          ((f[7] === 'host' && address(f[4], true)) || (f[7] === 'srflx' && mappedAddress(f[4]))))
      // Prefer low-cost interfaces when Chrome advertises several networks.
      // Retain one endpoint per host before spending the remaining wire budget
      // on additional ports. Older peers accept at most 300 characters.
      const cost = (f: string[]) => {
        const i = f.indexOf('network-cost')
        return i >= 0 && /^\d+$/.test(f[i + 1]) ? Number(f[i + 1]) : 0
      }
      const hosts = new Set<string>()
      const first: string[] = [], extra: string[] = []
      for (const f of eligible.sort((a, b) => cost(a) - cost(b))) {
        const host = f[4].toLowerCase()
        const endpoint = (f[7] === 'srflx' ? 's@' : '') + (host.includes(':') ? '[' + host + ']' : host) + ':' + f[5]
        if (first.includes(endpoint) || extra.includes(endpoint)) continue
        if (hosts.has(host)) extra.push(endpoint)
        else first.push(endpoint)
        hosts.add(host)
      }
      const paths: string[] = []
      let length = 0
      // Reserve room for each network class before repeated interfaces.
      const kind = (path: string) => path.startsWith('s@100.') && privateIPv4(path.slice(2).split(':')[0]) ? 'tailnet'
        : path.startsWith('s@') ? (path.startsWith('s@[') ? 'mapped6' : 'mapped4')
        : path.startsWith('[') ? (/^\[f[cd]/.test(path) ? 'ula' : 'v6')
        : path.startsWith('100.') && !path.includes('.local:') ? 'shared' : 'lan'
      const classes = new Set<string>()
      const primary = first.filter(path => {
        const key = kind(path)
        if (classes.has(key)) return false
        classes.add(key)
        return true
      })
      for (const endpoint of [...primary, ...first.filter(p => !primary.includes(p)), ...extra]) {
        const next = length + (paths.length ? 1 : 0) + endpoint.length
        if (next > 300) continue
        paths.push(endpoint)
        length = next
      }
      if (!paths.length) throw Error('NO_LAN')
      auth.push(paths.join(','))
    }
    return auth.join('~')
  }
  function unpack(token: string, type: 'offer' | 'answer') {
    const fields = token.split('~')
    const native = fields[0] === '1'
    if (
      native &&
      (type !== 'offer' ||
        fields.length !== 8 ||
        !validPort(fields[6]) ||
        !/^[a-f0-9]{32}$/.test(fields[7]))
    )
      throw Error()
    if (!native && (fields.length !== 6 || fields[0] !== (type === 'offer' ? 'web' : 'reply')))
      throw Error()
    const [user, pwd, fp, role, paths] = native
      ? [...fields.slice(3, 6), 'actpass', fields[1] + ':' + fields[2]]
      : fields.slice(1)
    if (
      !/^[a-zA-Z0-9+/]{4,256}$/.test(user) ||
      !/^[a-zA-Z0-9+/]{22,256}$/.test(pwd) ||
      !/^[a-f0-9]{64}$/i.test(fp) ||
      !(type === 'offer' ? role === 'actpass' : ['active', 'passive'].includes(role))
    )
      throw Error()
    const lines = [
      'v=0',
      'o=- 1 1 IN IP4 127.0.0.1',
      's=-',
      't=0 0',
      'a=group:BUNDLE 0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'c=IN IP4 0.0.0.0',
      'a=mid:0',
      'a=ice-ufrag:' + user,
      'a=ice-pwd:' + pwd,
      'a=fingerprint:sha-256 ' + fp.match(/../g)!.join(':'),
      'a=setup:' + role,
      'a=sctp-port:5000',
    ]
    if (paths.length > 300) throw Error()
    for (const [i, path] of paths.split(',').entries()) {
      const mapped = path.startsWith('s@')
      if (mapped && native) throw Error()
      const match = /^(?:\[([a-f0-9:]+)\]|([^:\[\]]+)):(\d+)$/i.exec(mapped ? path.slice(2) : path)
      if (!match || !validPort(match[3])) throw Error()
      const [, v6, v4, port] = match
      const host = v6 || v4
      if (mapped ? !mappedAddress(host) || !!v6 !== host.includes(':')
        : v6 ? native || !iceIPv6(v6) : !address(v4, !native)) throw Error()
      const priority = (mapped ? 1694498815 : 2130706431) - i
      const type = mapped ? 'srflx raddr ' + (v6 ? '::' : '0.0.0.0') + ' rport 0' : 'host'
      lines.push(
        'a=candidate:' + (i + 1) + ' 1 udp ' + priority + ' ' + host + ' ' + port + ' typ ' + type,
      )
    }
    return {
      description: { type, sdp: lines.join('\r\n') + '\r\n' },
      native,
      host: fields[1],
      endpoint: native
        ? 'http://' + fields[1] + ':' + fields[6] + '/portal/answer/' + fields[7] + '/'
        : null,
    }
  }
  async function gather(pc: RTCPeerConnection) {
    if (pc.iceGatheringState === 'complete') return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3500)
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          clearTimeout(timer)
          resolve()
        }
      }
    })
  }
  return { pack, unpack, gather }
})()

export const Exchange = (() => {
  const text = new TextEncoder()
  const hex = (bytes: ArrayBuffer | Uint8Array) =>
    Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
  const bytes = (s: string) => Uint8Array.from(s.match(/../g)!, (n) => parseInt(n, 16))
  const digest = async (s: string) => hex(await crypto.subtle.digest('SHA-256', text.encode(s)))
  async function open(
    code: string,
    url: URL,
    native = false,
    note = (_message: string) => {},
    translate = (key: string) => key,
  ) {
    let secret
    if (native) secret = code
    else {
      if (!/^[A-Z2-9]{8}(?:[A-Z2-9]{4})?$/.test(code)) throw Error(translate('请填写 8 位连接 ID'))
      const key = await crypto.subtle.importKey('raw', text.encode(code), 'PBKDF2', false, [
        'deriveBits',
      ])
      secret = hex(
        await crypto.subtle.deriveBits(
          { name: 'PBKDF2', hash: 'SHA-256', salt: text.encode('Portal Web v1'), iterations: 150000 },
          key,
          256,
        ),
      )
    }
    const id = await digest('id:' + secret)
    const key = await crypto.subtle.importKey('raw', bytes(secret), 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ])
    const owner = native
      ? await digest('take:' + secret)
      : hex(crypto.getRandomValues(new Uint8Array(32)))
    async function send(op: 'create' | 'take' | 'cancel' | 'reply' | 'get' | 'answer', value?: string) {
      const payload: Record<string, string> = { op, id }
      if (['create', 'take', 'cancel', 'reply'].includes(op)) payload.owner = owner
      if (value) {
        const iv = crypto.getRandomValues(new Uint8Array(12))
        payload.envelope =
          hex(iv) + hex(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(value)))
      }
      const r = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: op === 'cancel',
      })
      if (!r.ok) note('pair ' + op + ' HTTP ' + r.status)
      if (r.status === 429)
        throw Object.assign(Error(translate('配对请求过多，请稍后重试。')), { status: 429 })
      if (!r.ok)
        throw Object.assign(Error(translate('连接 ID 已失效或已被使用，请重新生成。')), {
          status: r.status,
        })
      const data = await r.json()
      if (!data || op === 'cancel') return ''
      if (typeof data !== 'string' || !/^[0-9a-f]{56,3000}$/.test(data)) throw Error()
      return new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: bytes(data.slice(0, 24)) },
          key,
          bytes(data.slice(24)),
        ),
      )
    }
    return send
  }
  return { open }
})()
