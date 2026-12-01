import { AudioQueue } from "./audio-queue.ts"
import type { AudioPlayer } from "./audio-player.ts"
import { FILE_EXTENSIONS, type KokoroTtsConfig } from "./config.ts"
import type { KokoroClient } from "./kokoro-client.ts"
import { createConsoleLogger, type TtsLogger } from "./logger.ts"
import { SentenceBuffer } from "./sentence-buffer.ts"
import { cleanText, isSpeakableTextPart, toSpeakableChunks } from "./text-processor.ts"

interface PartState {
  key: string
  sessionID: string
  messageID: string
  partID: string
  raw: string
  cleaned: string
  buffer: SentenceBuffer
}

type Role = "assistant" | "user" | "unknown"

export interface ControllerDependencies {
  config: KokoroTtsConfig
  client: KokoroClient
  player: AudioPlayer
  logger?: TtsLogger
}

export class TtsController {
  private readonly config: KokoroTtsConfig
  private readonly client: KokoroClient
  private readonly player: AudioPlayer
  private readonly logger: TtsLogger
  private readonly queue: AudioQueue

  private readonly assistantMessages = new Set<string>()
  private readonly userMessages = new Set<string>()
  private readonly parts = new Map<string, PartState>()
  private readonly messageParts = new Map<string, Set<string>>()
  private readonly sessionMessages = new Map<string, Set<string>>()
  private readonly finalizedMessages = new Set<string>()

  private activeMessageID?: string
  private lastResponseText = ""

  constructor(dependencies: ControllerDependencies) {
    this.config = dependencies.config
    this.client = dependencies.client
    this.player = dependencies.player
    this.logger = dependencies.logger ?? createConsoleLogger(this.config.verbose)
    this.queue = new AudioQueue(
      this.player,
      FILE_EXTENSIONS[this.config.responseFormat],
      this.logger,
      this.config.generationConcurrency,
    )
  }

  handleEvent(event: unknown): void {
    try {
      const type = readString(event, "type")
      const payload = payloadOf(event)

      if (type === "message.updated") this.onMessageUpdated(payload)
      else if (type === "message.part.updated") this.onPartUpdated(payload)
      else if (type === "message.part.removed") this.onPartRemoved(payload)
      else if (type === "message.removed") this.onMessageRemoved(payload)
      else if (type === "session.deleted") this.onSessionDeleted(payload)
      else if (type === "session.idle") this.onSessionIdle(payload)
    } catch (error) {
      this.logger.warn("event handling failed", error)
    }
  }

  handleCommand(args: string): void {
    void this.runCommand(args).catch((error) => this.logger.warn("command failed", error))
  }

  dispose(): void {
    this.queue.dispose()
    this.player.dispose()
  }

  private onMessageUpdated(payload: Record<string, unknown>): void {
    const info = payload.info
    if (!isRecord(info)) return

    const messageID = info.id
    const sessionID = info.sessionID
    if (typeof messageID !== "string" || typeof sessionID !== "string") return

    if (info.role === "user") {
      this.userMessages.add(messageID)
      this.clearPartsForMessage(messageID)
      return
    }

    if (info.role !== "assistant") return

    this.assistantMessages.add(messageID)
    this.addToSetMap(this.sessionMessages, sessionID, messageID)
    this.interruptForNewMessage(messageID)
    this.processPendingParts(messageID)

    if (isRecord(info.time) && typeof info.time.completed === "number") {
      this.finalizeMessage(messageID, info.error !== undefined)
    } else if (info.error !== undefined) {
      this.finalizeMessage(messageID, true)
    }
  }

  private onPartUpdated(payload: Record<string, unknown>): void {
    const part = payload.part
    if (!isSpeakableTextPart(part)) return

    const sessionID = readString(part, "sessionID")
    const messageID = readString(part, "messageID")
    const partID = readString(part, "id")
    if (!sessionID || !messageID || !partID) return

    const role = this.roleFor(messageID)
    if (role === "user") return
    if (this.finalizedMessages.has(messageID)) return

    const key = `${sessionID}:${partID}`
    let state = this.parts.get(key)
    if (!state) {
      state = {
        key,
        sessionID,
        messageID,
        partID,
        raw: "",
        cleaned: "",
        buffer: new SentenceBuffer(this.config.minChunkChars, this.config.maxChunkChars),
      }
      this.parts.set(key, state)
      this.addToSetMap(this.messageParts, messageID, key)
      this.addToSetMap(this.sessionMessages, sessionID, messageID)
    }

    state.raw = part.text
    if (role === "assistant") this.processState(state)
  }

  private onPartRemoved(payload: Record<string, unknown>): void {
    const sessionID = readString(payload, "sessionID")
    const partID = readString(payload, "partID")
    if (!sessionID || !partID) return

    const key = `${sessionID}:${partID}`
    const state = this.parts.get(key)
    if (!state) return

    this.parts.delete(key)
    this.messageParts.get(state.messageID)?.delete(key)
  }

  private onMessageRemoved(payload: Record<string, unknown>): void {
    const messageID = readString(payload, "messageID")
    if (messageID) this.clearPartsForMessage(messageID)
  }

  private onSessionDeleted(payload: Record<string, unknown>): void {
    const sessionID = readString(payload, "sessionID") ?? readString(payload.info, "id")
    if (!sessionID) return

    for (const messageID of this.sessionMessages.get(sessionID) ?? []) this.clearPartsForMessage(messageID)
    this.sessionMessages.delete(sessionID)
  }

  private onSessionIdle(payload: Record<string, unknown>): void {
    const sessionID = readString(payload, "sessionID")
    if (!sessionID) return

    for (const messageID of this.sessionMessages.get(sessionID) ?? []) {
      if (this.assistantMessages.has(messageID)) this.finalizeMessage(messageID, false)
    }
  }

  private processPendingParts(messageID: string): void {
    for (const key of this.messageParts.get(messageID) ?? []) {
      const state = this.parts.get(key)
      if (state) this.processState(state)
    }
  }

  private processState(state: PartState): void {
    const cleaned = cleanText(state.raw, this.config.readCodeBlocks)
    if (cleaned === state.cleaned) return

    let appended: string
    if (cleaned.startsWith(state.cleaned)) {
      appended = cleaned.slice(state.cleaned.length)
    } else {
      state.buffer.reset()
      appended = cleaned
    }
    state.cleaned = cleaned

    if (!this.config.enabled || !this.config.streaming || appended === "") return
    for (const chunk of state.buffer.push(appended)) this.enqueueChunk(chunk, true)
  }

  private finalizeMessage(messageID: string, interrupted: boolean): void {
    if (this.finalizedMessages.has(messageID)) return
    this.finalizedMessages.add(messageID)

    if (interrupted || !this.config.enabled) {
      if (interrupted) this.queue.interrupt()
      return
    }

    for (const key of this.messageParts.get(messageID) ?? []) {
      const state = this.parts.get(key)
      if (!state) continue

      const chunks = this.config.streaming
        ? state.buffer.flush(true)
        : toSpeakableChunks(state.cleaned, this.config.minChunkChars, this.config.maxChunkChars)

      for (const chunk of chunks) this.enqueueChunk(chunk, true)
    }
  }

  private enqueueChunk(chunk: string, record: boolean): void {
    if (chunk.trim() === "") return
    if (record) {
      this.lastResponseText = this.lastResponseText === "" ? chunk : `${this.lastResponseText} ${chunk}`
    }

    const config: KokoroTtsConfig = {
      ...this.config,
      playerArgs: [...this.config.playerArgs],
      extraBody: { ...this.config.extraBody },
    }

    this.queue.enqueue((signal) => this.client.synthesize(chunk, config, signal))
  }

  private interruptForNewMessage(messageID: string): void {
    if (this.activeMessageID === messageID) return
    this.activeMessageID = messageID
    if (this.config.interruptOnNewResponse) this.queue.interrupt()
  }

  private roleFor(messageID: string): Role {
    if (this.assistantMessages.has(messageID)) return "assistant"
    if (this.userMessages.has(messageID)) return "user"
    return "unknown"
  }

  private clearPartsForMessage(messageID: string): void {
    for (const key of this.messageParts.get(messageID) ?? []) this.parts.delete(key)
    this.messageParts.delete(messageID)
  }

  private addToSetMap(map: Map<string, Set<string>>, key: string, value: string): void {
    const existing = map.get(key)
    if (existing) existing.add(value)
    else map.set(key, new Set([value]))
  }

  private async runCommand(args: string): Promise<void> {
    const [action = "status", ...rest] = args.trim().split(/\s+/)
    const value = rest.join(" ").trim()

    switch (action.toLowerCase()) {
      case "on":
      case "enable":
        this.config.enabled = true
        this.logger.debug("TTS enabled")
        return
      case "off":
      case "disable":
        this.config.enabled = false
        this.queue.interrupt()
        this.logger.debug("TTS disabled")
        return
      case "stop":
        this.queue.interrupt()
        this.logger.debug("playback stopped")
        return
      case "replay":
        await this.replay()
        return
      case "voice":
        if (value === "") {
          this.logger.warn(`current voice: ${this.config.voice}`)
          return
        }
        this.config.voice = value
        this.logger.debug(`voice set to ${value}`)
        return
      case "speed": {
        if (value === "") {
          this.logger.warn(`current speed: ${this.config.speed}`)
          return
        }
        const speed = Number(value)
        if (!Number.isFinite(speed)) {
          this.logger.warn("speed must be a number between 0.25 and 4")
          return
        }
        this.config.speed = Math.min(4, Math.max(0.25, speed))
        this.logger.debug(`speed set to ${this.config.speed}`)
        return
      }
      case "pause":
        if (!(await this.player.pause())) this.logger.warn("mpv is not available for pause")
        return
      case "resume":
        if (!(await this.player.resume())) this.logger.warn("mpv is not available for resume")
        return
      case "status":
        this.logger.warn(
          `enabled=${this.config.enabled} voice=${this.config.voice} speed=${this.config.speed} streaming=${this.config.streaming}`,
        )
        return
      default:
        this.logger.warn("usage: /tts on|off|stop|replay|voice <name>|speed <rate>|pause|resume|status")
    }
  }

  private async replay(): Promise<void> {
    const text = this.lastResponseText.trim()
    if (text === "") {
      this.logger.warn("no response to replay")
      return
    }

    this.queue.interrupt()
    const chunks = toSpeakableChunks(text, this.config.minChunkChars, this.config.maxChunkChars)
    for (const chunk of chunks) this.enqueueChunk(chunk, false)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function payloadOf(event: unknown): Record<string, unknown> {
  if (!isRecord(event)) return {}
  if (isRecord(event.properties)) return event.properties
  if (isRecord(event.data)) return event.data
  return {}
}

function readString(source: unknown, key: string): string | undefined {
  if (!isRecord(source)) return undefined
  const value = source[key]
  return typeof value === "string" && value !== "" ? value : undefined
}
