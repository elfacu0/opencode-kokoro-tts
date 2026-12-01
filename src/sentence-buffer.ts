export class SentenceBuffer {
  private buffer = ""
  private readonly minChars: number
  private readonly maxChars: number

  constructor(minChars = 40, maxChars = 300) {
    this.minChars = minChars
    this.maxChars = maxChars
  }

  push(text: string): string[] {
    if (typeof text !== "string" || text === "") return []
    this.buffer += text
    return this.drain(false)
  }

  flush(force = false): string[] {
    return this.drain(force)
  }

  reset(): void {
    this.buffer = ""
  }

  private drain(force: boolean): string[] {
    const chunks: string[] = []
    const boundaries = /[.!?。！？…]+(?=\s|$)/g

    while (this.buffer.trim() !== "") {
      let emitted = false
      boundaries.lastIndex = 0

      for (const match of this.buffer.matchAll(boundaries)) {
        const end = (match.index ?? 0) + match[0].length
        const sentence = this.buffer.slice(0, end).trim()
        if (sentence.length < this.minChars) continue
        if (/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|No)\.$/i.test(sentence)) continue

        chunks.push(sentence)
        this.buffer = this.buffer.slice(end).trimStart()
        emitted = true
        break
      }

      if (emitted) continue

      if (this.buffer.length >= this.maxChars) {
        const cut = this.buffer.lastIndexOf(" ", this.maxChars)
        const at = cut > this.minChars ? cut : this.maxChars
        chunks.push(this.buffer.slice(0, at).trim())
        this.buffer = this.buffer.slice(at).trimStart()
        continue
      }

      break
    }

    const rest = this.buffer.trim()
    if (force && rest !== "") {
      chunks.push(rest)
      this.buffer = ""
    }

    return chunks
  }
}
