import type { KokoroTtsConfig } from "./config.ts"

export class KokoroError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = "KokoroError"
    this.status = status
  }
}

export interface KokoroClient {
  synthesize(text: string, config: KokoroTtsConfig, signal?: AbortSignal): Promise<Buffer>
}

export class HttpKokoroClient implements KokoroClient {
  private readonly fetchImpl: typeof fetch

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl
  }

  async synthesize(text: string, config: KokoroTtsConfig, signal?: AbortSignal): Promise<Buffer> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), config.requestTimeoutMs)
    const onAbort = () => controller.abort()

    if (signal) {
      if (signal.aborted) controller.abort()
      else signal.addEventListener("abort", onAbort, { once: true })
    }

    try {
      const body = {
        model: config.model,
        input: text,
        voice: config.voice,
        response_format: config.responseFormat,
        speed: config.speed,
        stream: false,
        ...config.extraBody,
      }

      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`

      const response = await this.fetchImpl(config.apiUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      })

      if (!response.ok) {
        const detail = (await response.text().catch(() => "")).slice(0, 300)
        throw new KokoroError(`Kokoro HTTP ${response.status}${detail ? `: ${detail}` : ""}`, response.status)
      }

      const contentType = response.headers.get("content-type")?.toLowerCase() ?? ""
      if (contentType.includes("json") || contentType.startsWith("text/")) {
        const detail = (await response.text().catch(() => "")).slice(0, 300)
        throw new KokoroError(`Kokoro returned non-audio response${detail ? `: ${detail}` : ""}`)
      }

      const audio = Buffer.from(await response.arrayBuffer())
      if (audio.byteLength === 0) throw new KokoroError("Kokoro returned empty audio")

      return audio
    } catch (error) {
      if (error instanceof KokoroError) throw error
      if (controller.signal.aborted && signal?.aborted) throw new KokoroError("Kokoro request interrupted")
      if (controller.signal.aborted) throw new KokoroError("Kokoro request timed out")
      throw new KokoroError(error instanceof Error ? error.message : String(error))
    } finally {
      clearTimeout(timeout)
      if (signal) signal.removeEventListener("abort", onAbort)
    }
  }
}
