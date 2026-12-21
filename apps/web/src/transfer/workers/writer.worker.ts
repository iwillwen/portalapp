export {}
let access: FileSystemSyncAccessHandle | null = null,
  parts: BlobPart[] = []
self.onmessage = async ({ data: { id, op, handle, exclusive, position, chunk, slot } }) => {
  try {
    let blob
    if (op === 'open') {
      if (handle) access = exclusive
        ? await handle.createSyncAccessHandle()
        : await handle.createSyncAccessHandle({ mode: 'readwrite-unsafe' })
    } else if (op === 'write') {
      if (access) {
        let written = 0
        while (written < chunk.byteLength) {
          const remaining = written ? chunk.slice(written) : chunk
          const count = access.write(remaining, { at: position + written })
          if (!count || count > remaining.byteLength) throw Error()
          written += count
        }
      } else parts[slot] = chunk
    } else if (op === 'close') {
      if (access) {
        try {
          access.flush()
        } finally {
          access.close()
          access = null
        }
      } else blob = new Blob(parts)
      parts = []
    } else if (op === 'abort') {
      access?.close()
      access = null
      parts = []
    }
    self.postMessage({ id, blob })
  } catch (e) {
    self.postMessage({
      id,
      failed: true,
      quota: e instanceof DOMException && e.name === 'QuotaExceededError',
    })
  }
}
