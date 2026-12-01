export interface TtsLogger {
  debug(message: string, meta?: unknown): void
  warn(message: string, meta?: unknown): void
  error(message: string, meta?: unknown): void
}

export function createConsoleLogger(verbose = false): TtsLogger {
  const prefix = "[kokoro-tts]"
  return {
    debug: (message, meta) => {
      if (verbose) console.debug(prefix, message, meta ?? "")
    },
    warn: (message, meta) => console.warn(prefix, message, meta ?? ""),
    error: (message, meta) => console.error(prefix, message, meta ?? ""),
  }
}
