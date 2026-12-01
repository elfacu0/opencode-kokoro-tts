import type { Config, Hooks, Plugin as V1Plugin } from "@opencode-ai/plugin"
import { parseConfig } from "./config.ts"
import { HttpKokoroClient } from "./kokoro-client.ts"
import { createConsoleLogger } from "./logger.ts"
import { MpvAudioPlayer } from "./audio-player.ts"
import { TtsController } from "./tts-controller.ts"

type CommandRegistration = { dispose(): Promise<void> | void }
type CommandEditor = {
  add(command: {
    name: string
    description: string
    execute(input: { prompt: { text: string } }): Promise<void>
  }): void
}
type EventSource = {
  subscribe(options?: { signal?: AbortSignal }): AsyncIterable<{ type?: string }>
}
type V2Context = {
  options?: unknown
  command?: { transform(register: (editor: CommandEditor) => void): Promise<CommandRegistration> }
  event?: EventSource
  events?: EventSource
}
type V2Cleanup = () => Promise<void> | void
type V2Plugin = { id: string; setup(ctx: V2Context): Promise<V2Cleanup> }

const EVENT_TYPES = [
  "message.updated",
  "message.part.updated",
  "message.part.removed",
  "message.removed",
  "session.deleted",
  "session.idle",
] as const

const controllers = new Map<string, { controller: TtsController; refs: number }>()
let v1EventHookActive = false
let v1CommandHookActive = false

function controllerKey(options: unknown): string {
  return JSON.stringify(options ?? null)
}

function acquireController(options: unknown): TtsController {
  const key = controllerKey(options)
  let entry = controllers.get(key)
  if (!entry) {
    const config = parseConfig(options)
    const logger = createConsoleLogger(config.verbose)
    logger.debug("loaded", { apiUrl: config.apiUrl, voice: config.voice, streaming: config.streaming })
    entry = {
      controller: new TtsController({
        config,
        logger,
        client: new HttpKokoroClient(),
        player: new MpvAudioPlayer(config.player, config.playerArgs),
      }),
      refs: 0,
    }
    controllers.set(key, entry)
  }
  entry.refs++
  return entry.controller
}

function releaseController(options: unknown): void {
  const key = controllerKey(options)
  const entry = controllers.get(key)
  if (!entry) return
  entry.refs--
  if (entry.refs > 0) return
  controllers.delete(key)
  entry.controller.dispose()
}

function commandText(text: string): string {
  const match = text.trim().match(/^\/tts(?:\s+([\s\S]*))?$/i)
  return (match?.[1] ?? text).trim()
}

function isKnownEvent(event: { type?: string }): boolean {
  return !!event.type && (EVENT_TYPES as readonly string[]).includes(event.type)
}

const v2Plugin: V2Plugin = {
  id: "kokoro-tts",
  async setup(ctx) {
    const controller = acquireController(ctx.options)
    let registration: CommandRegistration | undefined

    if (ctx.command?.transform) {
      registration = await ctx.command.transform((editor) => {
        editor.add({
          name: "tts",
          description: "Control Kokoro TTS: on, off, stop, replay, voice, speed, pause, resume, status",
          execute: async ({ prompt }) => {
            if (!v1CommandHookActive) await controller.handleCommand(commandText(prompt.text))
          },
        })
      })
    }

    const events = ctx.event ?? ctx.events
    const abort = events?.subscribe ? new AbortController() : undefined
    if (events?.subscribe && abort) {
      void (async () => {
        for await (const event of events.subscribe({ signal: abort.signal })) {
          if (v1EventHookActive || !isKnownEvent(event)) continue
          controller.handleEvent(event)
        }
      })().catch((error: unknown) => {
        if (!abort.signal.aborted) console.warn("[kokoro-tts] event stream failed", error)
      })
    }

    return async () => {
      abort?.abort()
      try {
        await registration?.dispose()
      } finally {
        releaseController(ctx.options)
      }
    }
  },
}

const server: V1Plugin = async (_input, options) => {
  const controller = acquireController(options)
  v1EventHookActive = true
  v1CommandHookActive = true

  const hooks: Hooks = {
    event: async ({ event }) => controller.handleEvent(event),
    config: async (config: Config) => {
      config.command ??= {}
      config.command.tts ??= {
        template: "",
        description: "Control Kokoro TTS: on, off, stop, replay, voice, speed, pause, resume, status",
      }
    },
    "command.execute.before": async (input, output) => {
      if (input.command !== "tts") return
      output.parts.length = 0
      await controller.handleCommand(input.arguments ?? "")
    },
    dispose: async () => {
      v1EventHookActive = false
      v1CommandHookActive = false
      releaseController(options)
    },
  } as Hooks

  return hooks
}

export default {
  ...v2Plugin,
  server,
}
