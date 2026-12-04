declare module 'quagga' {
  interface QuaggaConfig {
    inputStream?: {
      name?: string
      type?: string
      target?: HTMLElement | null
      constraints?: {
        facingMode?: string
        width?: { ideal?: number; min?: number; max?: number }
        height?: { ideal?: number; min?: number; max?: number }
      }
      area?: {
        top?: string
        right?: string
        bottom?: string
        left?: string
      }
    }
    locator?: {
      patchSize?: string
      halfSample?: boolean
    }
    numOfWorkers?: number
    decoder?: {
      readers?: string[]
    }
    locate?: boolean
  }

  interface QuaggaResult {
    codeResult?: {
      code?: string
      format?: string
    }
  }

  function init(config: QuaggaConfig, callback: (err: any) => void): void
  function start(): void
  function stop(): void
  function onDetected(callback: (result: QuaggaResult) => void): void
  function onProcessed(callback: (result: QuaggaResult) => void): void
  function offDetected(callback: (result: QuaggaResult) => void): void

  const _default: {
    init: typeof init
    start: typeof start
    stop: typeof stop
    onDetected: typeof onDetected
    onProcessed: typeof onProcessed
    offDetected: typeof offDetected
  }
  export default _default
}
