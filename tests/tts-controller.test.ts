import test from "node:test"
import assert from "node:assert/strict"
import { parseConfig, type KokoroTtsConfig } from "../src/config.ts"
import type { AudioPlayer } from "../src/audio-player.ts"
import type { KokoroClient } from "../src/kokoro-client.ts"
import { TtsController } from "../src/tts-controller.ts"

class RecordingClient implements KokoroClient {
  readonly texts: string[] = []

  async synthesize(text: string, _config: KokoroTtsConfig): Promise<Buffer> {
    this.texts.push(text)
    return Buffer.from("audio")
  }
}

class RecordingPlayer implements AudioPlayer {
  stops = 0

  async play(): Promise<void> {}

  stop(): void {
    this.stops += 1
  }

  async pause(): Promise<boolean> {
    return true
  }

  async resume(): Promise<boolean> {
    return true
  }

  isAvailable(): boolean {
    return true
  }

  dispose(): void {}
}

function messageUpdated(id: string, role: "assistant" | "user", completed = false) {
  return {
    type: "message.updated",
    properties: {
      sessionID: "s1",
      info: {
        id,
        sessionID: "s1",
        role,
        time: completed ? { created: 1, completed: 2 } : { created: 1 },
      },
    },
  }
}

function partUpdated(text: string, messageID = "m1", partID = "p1") {
  return {
    type: "message.part.updated",
    properties: {
      sessionID: "s1",
      part: { id: partID, sessionID: "s1", messageID, type: "text", text },
      time: 1,
    },
  }
}

function makeController() {
  const client = new RecordingClient()
  const player = new RecordingPlayer()
  const controller = new TtsController({
    config: parseConfig({ minChunkChars: 20 }),
    client,
    player,
    logger: { debug() {}, warn() {}, error() {} },
  })
  return { controller, client, player }
}

test("duplicate part updates do not produce duplicate speech", () => {
  const { controller, client } = makeController()
  const sentence = "This is a complete sentence that is long enough for TTS."

  controller.handleEvent(messageUpdated("m1", "assistant"))
  controller.handleEvent(partUpdated(sentence))
  controller.handleEvent(partUpdated(sentence))
  controller.handleEvent(messageUpdated("m1", "assistant", true))

  assert.equal(client.texts.length, 1)
  assert.equal(client.texts[0], sentence)
})

test("user messages are never spoken", () => {
  const { controller, client } = makeController()

  controller.handleEvent(messageUpdated("u1", "user"))
  controller.handleEvent(partUpdated("This is a user message that should never be spoken.", "u1"))
  controller.handleEvent(messageUpdated("u1", "user", true))

  assert.equal(client.texts.length, 0)
})

test("streaming text is flushed on completion and new responses interrupt playback", () => {
  const { controller, client, player } = makeController()

  controller.handleEvent(messageUpdated("m1", "assistant"))
  controller.handleEvent(partUpdated("This text has no final punctuation yet"))
  assert.equal(client.texts.length, 0)

  controller.handleEvent(messageUpdated("m1", "assistant", true))
  assert.deepEqual(client.texts, ["This text has no final punctuation yet"])

  const stopsBefore = player.stops
  controller.handleEvent(messageUpdated("m2", "assistant"))
  assert.ok(player.stops > stopsBefore)
})
