interface Navigator {
  connection?: EventTarget & { type?: string }
}
interface Window {
  showSaveFilePicker?(options: { suggestedName: string }): Promise<FileSystemFileHandle>
  BarcodeDetector?: new (options: { formats: string[] }) => {
    detect: (source: HTMLCanvasElement) => Promise<{ rawValue: string }[]>
  }
}
