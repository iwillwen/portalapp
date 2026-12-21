import { readRange } from '../../packages/sdk/src/ranges'
let file: File, token: number
self.onmessage = async ({ data }) => {
  if (data.file) {
    file = data.file
    token = data.token
    return
  }
  const { index } = data
  try {
    const frames = await readRange(file, token, index)
    self.postMessage({ index, frames }, { transfer: frames })
  } catch {
    self.postMessage({ index })
  }
}
