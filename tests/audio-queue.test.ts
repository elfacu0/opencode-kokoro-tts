import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { AudioQueue } from "../src/audio-queue.ts"
import type { AudioPlayer } from "../src/audio-player.ts"
import { createConsoleLogger } from "../src/logger.ts"

class RecordingPlayer implements AudioPlayer {
  readonly played: string[] = []
  stops = 0
  paused = false

  async play(file: string): Promise<void> {
    this.played.push(await readFile(file, "utf8"))
  }

  stop(): void {
    this.stops += 1
  }

  async pause(): Promise<boolean> {
    this.paused = true
    return true
  }

  async resume(): Promise<boolean> {
    this.paused = false
    return true
  }

  isAvailable(): boolean {
    return true
  }

  dispose(): void {}
}

function generate(label: string, delayMs: number) {
  return async () => {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    return Buffer.from(label)
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

test("AudioQueue preserves order when generation finishes out of order", async () => {
  const player = new RecordingPlayer()
  const queue = new AudioQueue(player, "mp3", createConsoleLogger(false), 4)

  queue.enqueue(generate("one", 60))
  queue.enqueue(generate("two", 10))
  queue.enqueue(generate("three", 30))

  await waitFor(() => player.played.length === 3)
  assert.deepEqual(player.played, ["one", "two", "three"])
  queue.dispose()
})

test("AudioQueue interrupt stops playback and drops pending audio", async () => {
  const player = new RecordingPlayer()
  const queue = new AudioQueue(player, "mp3", createConsoleLogger(false), 4)

  queue.enqueue(generate("first", 1))
  queue.enqueue(generate("second", 200))
  await waitFor(() => player.played.length === 1)

  queue.interrupt()
  await new Promise((resolve) => setTimeout(resolve, 250))

  assert.deepEqual(player.played, ["first"])
  assert.ok(player.stops >= 1)
  queue.dispose()
})
