export type ResponseFormat = "mp3" | "wav" | "opus" | "flac" | "aac" | "pcm"

export interface KokoroTtsConfig {
  enabled: boolean
  apiUrl: string
  model: string
  voice: string
  responseFormat: ResponseFormat
  player: string
  playerArgs: string[]
  streaming: boolean
  readCodeBlocks: boolean
  interruptOnNewResponse: boolean
  speed: number
  apiKey?: string
  extraBody: Record<string, unknown>
  requestTimeoutMs: number
  minChunkChars: number
  maxChunkChars: number
  generationConcurrency: number
  verbose: boolean
}

const RESPONSE_FORMATS: ResponseFormat[] = ["mp3", "wav", "opus", "flac", "aac", "pcm"]

export const DEFAULT_CONFIG: KokoroTtsConfig = {
  enabled: true,
  apiUrl: "http://localhost:8880/v1/audio/speech",
  model: "kokoro",
  voice: "af_heart",
  responseFormat: "mp3",
  player: "mpv",
  playerArgs: [],
  streaming: true,
  readCodeBlocks: false,
  interruptOnNewResponse: true,
  speed: 1,
  extraBody: {},
  requestTimeoutMs: 30_000,
  minChunkChars: 40,
  maxChunkChars: 300,
  generationConcurrency: 2,
  verbose: false,
}

export const FILE_EXTENSIONS: Record<ResponseFormat, string> = {
  mp3: "mp3",
  wav: "wav",
  opus: "opus",
  flac: "flac",
  aac: "aac",
  pcm: "pcm",
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function boolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback
}

function string(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : fallback
}

function number(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function parseConfig(options: unknown): KokoroTtsConfig {
  const root = isRecord(options) ? options : {}
  const raw = isRecord(root.kokoroTts) ? root.kokoroTts : root
  const responseFormat = RESPONSE_FORMATS.includes(raw.responseFormat as ResponseFormat)
    ? (raw.responseFormat as ResponseFormat)
    : DEFAULT_CONFIG.responseFormat
  const playerArgs = Array.isArray(raw.playerArgs)
    ? raw.playerArgs.filter((item): item is string => typeof item === "string")
    : DEFAULT_CONFIG.playerArgs
  const apiKey = typeof raw.apiKey === "string" && raw.apiKey.trim() !== "" ? raw.apiKey.trim() : undefined

  return {
    enabled: boolean(raw.enabled, DEFAULT_CONFIG.enabled),
    apiUrl: string(raw.apiUrl, DEFAULT_CONFIG.apiUrl),
    model: string(raw.model, DEFAULT_CONFIG.model),
    voice: string(raw.voice, DEFAULT_CONFIG.voice),
    responseFormat,
    player: string(raw.player, DEFAULT_CONFIG.player),
    playerArgs: [...playerArgs],
    streaming: boolean(raw.streaming, DEFAULT_CONFIG.streaming),
    readCodeBlocks: boolean(raw.readCodeBlocks, DEFAULT_CONFIG.readCodeBlocks),
    interruptOnNewResponse: boolean(raw.interruptOnNewResponse, DEFAULT_CONFIG.interruptOnNewResponse),
    speed: number(raw.speed, DEFAULT_CONFIG.speed, 0.25, 4),
    apiKey,
    extraBody: isRecord(raw.extraBody) ? { ...raw.extraBody } : {},
    requestTimeoutMs: number(raw.requestTimeoutMs, DEFAULT_CONFIG.requestTimeoutMs, 1000, 300_000),
    minChunkChars: number(raw.minChunkChars, DEFAULT_CONFIG.minChunkChars, 1, 500),
    maxChunkChars: number(raw.maxChunkChars, DEFAULT_CONFIG.maxChunkChars, 50, 2000),
    generationConcurrency: Math.round(number(raw.generationConcurrency, DEFAULT_CONFIG.generationConcurrency, 1, 8)),
    verbose: boolean(raw.verbose, DEFAULT_CONFIG.verbose),
  }
}
