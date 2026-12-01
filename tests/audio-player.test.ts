import test from "node:test"
import assert from "node:assert/strict"
import { writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AudioPlayerError, MpvAudioPlayer } from "../src/audio-player.ts"

test("MpvAudioPlayer marks missing executable as unavailable", async () => {
  const file = join(tmpdir(), `kokoro-tts-missing-player-${process.pid}.mp3`)
  await writeFile(file, Buffer.from("audio"))
  const player = new MpvAudioPlayer("kokoro-tts-definitely-missing-player")

  try {
    await assert.rejects(player.play(file), AudioPlayerError)
    assert.equal(player.isAvailable(), false)
  } finally {
    await rm(file, { force: true })
    player.dispose()
  }
})
