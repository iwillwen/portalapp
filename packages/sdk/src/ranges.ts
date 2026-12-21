export const payloadSize = 16384 - 8
export const framesPerRange = 8
export const rangeSize = framesPerRange * payloadSize
export async function readRange(file: File, token: number, index: number) {
  const offset = index * rangeSize
  const bytes = new Uint8Array(await file.slice(offset, offset + rangeSize).arrayBuffer())
  if (bytes.length !== Math.min(file.size - offset, rangeSize)) throw Error()
  const frames: ArrayBuffer[] = []
  for (let start = 0; start < bytes.length; start += payloadSize) {
    const part = bytes.subarray(start, start + payloadSize)
    const frame = new Uint8Array(8 + part.length)
    const header = new DataView(frame.buffer)
    header.setUint32(0, token)
    header.setUint32(4, (offset + start) / payloadSize)
    frame.set(part, 8)
    frames.push(frame.buffer)
  }
  return frames
}
