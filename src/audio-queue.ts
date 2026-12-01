import { randomUUID } from "node:crypto"
import { writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AudioPlayer } from "./audio-player.ts"
import type { TtsLogger } from "./logger.ts"

export type AudioGenerator = (signal: AbortSignal) => Promise<Buffer | null>

interface QueueItem {
  generate: AudioGenerator
  epoch: number
  promise?: Promise<Buffer | null>
  cancelled: boolean
}

export class AudioQueue {
  private items: QueueItem[] = []
  private epoch = 0
  private generationAbort = new AbortController()
  private activeGenerations = 0
  private draining = false

  private readonly player: AudioPlayer
  private readonly extension: string
  private readonly logger: TtsLogger
  private readonly maxConcurrency: number

  constructor(player: AudioPlayer, extension: string, logger: TtsLogger, maxConcurrency = 2) {
    this.player = player
    this.extension = extension
    this.logger = logger
    this.maxConcurrency = maxConcurrency
  }

  enqueue(generate: AudioGenerator): void {
    const item: QueueItem = { generate, epoch: this.epoch, cancelled: false }
    this.items.push(item)
    this.startGenerations()
    void this.drain()
  }

  interrupt(): void {
    this.epoch += 1
    this.generationAbort.abort()
    this.generationAbort = new AbortController()
    this.items.forEach((item) => {
      item.cancelled = true
    })
    this.items = []
    this.player.stop()
  }

  dispose(): void {
    this.interrupt()
    this.items = []
  }

  private startGenerations(): void {
    while (this.activeGenerations < this.maxConcurrency) {
      const item = this.items.find((candidate) => !candidate.promise && !candidate.cancelled)
      if (!item) return

      const signal = this.generationAbort.signal
      this.activeGenerations += 1
      const promise = item
        .generate(signal)
        .catch((error: unknown) => {
          if (signal.aborted) return null
          throw error
        })
        .finally(() => {
          this.activeGenerations -= 1
          this.startGenerations()
        })

      promise.catch(() => {})
      item.promise = promise
    }
  }

  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true

    try {
      while (this.items.length > 0) {
        const item = this.items[0]!
        if (item.cancelled || item.epoch !== this.epoch || !item.promise) {
          this.items.shift()
          continue
        }

        try {
          const audio = await item.promise
          if (audio && !item.cancelled && item.epoch === this.epoch && this.player.isAvailable()) {
            await this.playAudio(audio)
          }
        } catch (error) {
          if (!item.cancelled && item.epoch === this.epoch) {
            this.logger.warn("audio generation or playback failed", error)
          }
        } finally {
          if (this.items[0] === item) this.items.shift()
        }
      }
    } finally {
      this.draining = false
    }
  }

  private async playAudio(audio: Buffer): Promise<void> {
    const file = join(tmpdir(), `kokoro-tts-${randomUUID()}.${this.extension}`)
    await writeFile(file, audio, { mode: 0o600 })

    try {
      await this.player.play(file)
    } finally {
      await rm(file, { force: true }).catch(() => {})
    }
  }
}
