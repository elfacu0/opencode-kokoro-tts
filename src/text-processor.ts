export interface TextPartLike {
  type: "text"
  text: string
  synthetic?: boolean
  ignored?: boolean
}

export function isSpeakableTextPart(part: unknown): part is TextPartLike {
  if (typeof part !== "object" || part === null) return false
  const candidate = part as Record<string, unknown>
  return (
    candidate.type === "text" &&
    typeof candidate.text === "string" &&
    candidate.synthetic !== true &&
    candidate.ignored !== true
  )
}

function decodeEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    ndash: "–",
    mdash: "—",
    hellip: "…",
  }

  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => named[name.toLowerCase()] ?? match)
}

function removeCode(text: string, readCodeBlocks: boolean): string {
  const fence = /```([\s\S]*?)```|~~~([\s\S]*?)~~~/g
  const withFences = text.replace(fence, (match, a?: string, b?: string) => {
    if (!readCodeBlocks) return " "
    return ` ${a ?? b ?? ""} `
  })

  return withFences.replace(/`([^`\n]*)`/g, (_match, inner: string) => {
    return readCodeBlocks ? inner : ""
  })
}

function removeMarkdown(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .split("\n")
    .map((line) => {
      const trimmed = line.trim()
      if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(trimmed)) return ""
      if (trimmed.includes("|")) {
        return trimmed
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(", ")
      }
      return trimmed
        .replace(/^\s{0,3}#{1,6}\s*/, "")
        .replace(/^\s{0,3}>\s?/, "")
        .replace(/^\s*([-*+]|\d+[.)])\s+\[[ xX]\]\s*/, "")
        .replace(/^\s*([-*+]|\d+[.)])\s+/, "")
        .replace(/^\s*(---+|\*\*\*+|___+)\s*$/, "")
    })
    .join("\n")
}

export function cleanText(text: string, readCodeBlocks = false): string {
  if (typeof text !== "string") return ""

  const withoutCode = removeCode(text, readCodeBlocks)
  const withoutHtml = withoutCode
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s*\[(?:tool|function|system|metadata)[^\]]*\]\s*$/gim, " ")

  return decodeEntities(removeMarkdown(withoutHtml))
    .replace(/[\t\r\f\v]+/g, " ")
    .replace(/[ \u00a0]{2,}/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\s+|\s+$/g, "")
}

export function toSpeakableChunks(text: string, minChars: number, maxChars: number): string[] {
  const cleaned = cleanText(text)
  if (cleaned === "") return []

  const chunks: string[] = []
  let rest = cleaned
  const boundaries = /[.!?。！？…]+(?=\s|$)/g

  while (rest.length > 0) {
    let emitted = false
    boundaries.lastIndex = 0

    for (const match of rest.matchAll(boundaries)) {
      const end = (match.index ?? 0) + match[0].length
      const sentence = rest.slice(0, end)
      if (sentence.trim().length < minChars) continue
      if (/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|No)\.$/i.test(sentence.trim())) continue

      chunks.push(sentence.trim())
      rest = rest.slice(end).trimStart()
      emitted = true
      break
    }

    if (emitted) continue
    if (rest.length <= maxChars) break

    const cut = rest.lastIndexOf(" ", maxChars)
    const at = cut > minChars ? cut : maxChars
    chunks.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trimStart()
  }

  if (rest.trim() !== "") chunks.push(rest.trim())
  return chunks
}
