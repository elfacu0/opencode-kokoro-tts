import test from "node:test"
import assert from "node:assert/strict"
import { DEFAULT_CONFIG, parseConfig } from "../src/config.ts"
import { HttpKokoroClient, KokoroError } from "../src/kokoro-client.ts"

function response(
  body: ConstructorParameters<typeof Response>[0],
  status = 200,
  contentType = "audio/mpeg",
): Response {
  return new Response(body, { status, headers: { "content-type": contentType } })
}

test("KokoroClient sends configured OpenAI-compatible request", async () => {
  let captured: { url?: string; init?: RequestInit } = {}
  const fetchImpl: typeof fetch = async (url, init) => {
    captured = { url: String(url), init }
    return response(Buffer.from("audio-bytes"))
  }
  const config = { ...parseConfig({}), apiKey: "test-key", speed: 1.25, voice: "af_bella" }
  const client = new HttpKokoroClient(fetchImpl)

  const audio = await client.synthesize("Hello world.", config)

  assert.equal(audio.toString(), "audio-bytes")
  assert.equal(captured.url, DEFAULT_CONFIG.apiUrl)
  assert.equal(captured.init?.method, "POST")
  const headers = new Headers(captured.init?.headers)
  assert.equal(headers.get("content-type"), "application/json")
  assert.equal(headers.get("authorization"), "Bearer test-key")
  assert.deepEqual(JSON.parse(String(captured.init?.body)), {
    model: "kokoro",
    input: "Hello world.",
    voice: "af_bella",
    response_format: "mp3",
    speed: 1.25,
    stream: false,
  })
})

test("KokoroClient reports HTTP and invalid audio errors", async () => {
  const failing = new HttpKokoroClient(async () => response("server exploded", 500, "text/plain"))
  await assert.rejects(failing.synthesize("hello", parseConfig({})), (error: unknown) => {
    assert.ok(error instanceof KokoroError)
    assert.equal(error.status, 500)
    assert.match(error.message, /server exploded/)
    return true
  })

  const invalid = new HttpKokoroClient(async () => response('{"error":"bad"}', 200, "application/json"))
  await assert.rejects(invalid.synthesize("hello", parseConfig({})), /non-audio response/)
})

test("parseConfig accepts nested plugin options and clamps speed", () => {
  const config = parseConfig({ kokoroTts: { voice: "am_adam", speed: 99, streaming: false } })

  assert.equal(config.voice, "am_adam")
  assert.equal(config.speed, 4)
  assert.equal(config.streaming, false)
})
