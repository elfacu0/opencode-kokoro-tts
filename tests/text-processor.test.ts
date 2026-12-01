import test from "node:test"
import assert from "node:assert/strict"
import { cleanText, isSpeakableTextPart, toSpeakableChunks } from "../src/text-processor.ts"

test("cleanText removes markdown formatting and preserves punctuation", () => {
  const input = [
    "# Title",
    "",
    "Hello **world** with [a link](https://example.com) and `code`.",
    "",
    "- first item",
    "1. second item",
    "",
    "| a | b |",
    "| --- | --- |",
    "| c | d |",
    "",
    "<div>HTML &amp; entities</div>",
  ].join("\n")

  const output = cleanText(input)

  assert.equal(output.includes("#"), false)
  assert.equal(output.includes("**"), false)
  assert.equal(output.includes("https://example.com"), false)
  assert.equal(output.includes("`"), false)
  assert.equal(output.includes("---"), false)
  assert.equal(output.includes("<div>"), false)
  assert.match(output, /Hello world with a link and/)
  assert.match(output, /HTML & entities/)
  assert.match(output, /first item/)
  assert.match(output, /c, d/)
})

test("cleanText skips fenced code by default and keeps it when requested", () => {
  const input = "Before.\n\n```ts\nconst secret = 42\n```\n\nAfter."

  assert.match(cleanText(input), /Before\.\s+After\./)
  assert.match(cleanText(input, true), /const secret = 42/)
})

test("isSpeakableTextPart ignores synthetic, ignored, and tool parts", () => {
  assert.equal(isSpeakableTextPart({ type: "text", text: "hello" }), true)
  assert.equal(isSpeakableTextPart({ type: "text", text: "hello", synthetic: true }), false)
  assert.equal(isSpeakableTextPart({ type: "text", text: "hello", ignored: true }), false)
  assert.equal(isSpeakableTextPart({ type: "tool", text: "hello" }), false)
})

test("toSpeakableChunks avoids tiny chunks and respects maximum length", () => {
  const chunks = toSpeakableChunks("First sentence here. Second sentence here. " + "word ".repeat(100), 10, 120)

  assert.ok(chunks.length >= 2)
  assert.equal(chunks[0], "First sentence here.")
  for (const chunk of chunks) assert.ok(chunk.length <= 130)
})
