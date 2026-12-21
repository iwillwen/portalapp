export {}
let access: FileSystemSyncAccessHandle | null = null,
  parts: BlobPart[] = []
self.onmessage = async ({ data: { id, op, handle, position, chunk, slot } }) => {
  try {
    let blob
    if (op === 'open') {
      if (handle) access = await handle.createSyncAccessHandle({ mode: 'readwrite-unsafe' })
    } else if (op === 'write') {
      if (access) {
        if (access.write(chunk, { at: position }) !== chunk.byteLength) throw Error()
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
