export function bytes(size: number) {
  let i = 0
  while (size >= 1024 && i < 4) {
    size /= 1024
    i++
  }
  return size.toFixed(i ? 1 : 0) + [' B', ' KB', ' MB', ' GB', ' TB'][i]
}
