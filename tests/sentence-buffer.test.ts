import test from "node:test"
import assert from "node:assert/strict"
import { SentenceBuffer } from "../src/sentence-buffer.ts"

test("SentenceBuffer emits completed sentences only after minimum length", () => {
  const buffer = new SentenceBuffer(20, 200)

  assert.deepEqual(buffer.push("Hi. "), [])
  assert.deepEqual(buffer.push("This is a complete sentence. Keep going"), ["Hi. This is a complete sentence."])
  assert.deepEqual(buffer.flush(true), ["Keep going"])
})

test("SentenceBuffer does not split abbreviations or decimals", () => {
  const buffer = new SentenceBuffer(10, 200)

  assert.deepEqual(buffer.push("Dr. Smith paid 3.14 dollars. "), ["Dr. Smith paid 3.14 dollars."])
  assert.deepEqual(buffer.flush(), [])
})

test("SentenceBuffer splits long unpunctuated text at word boundaries", () => {
  const buffer = new SentenceBuffer(10, 40)
  const chunks = buffer.push("word ".repeat(30))

  assert.ok(chunks.length >= 2)
  assert.ok(chunks.every((chunk) => chunk.length <= 45))
  assert.equal(chunks.every((chunk) => !chunk.includes("  ")), true)
})
