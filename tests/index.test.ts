import test from "node:test"
import assert from "node:assert/strict"
import plugin from "../src/index.ts"

const options = { kokoroTts: { player: "/bin/true" } }

type CommandEditor = {
  add(command: {
    name: string
    description: string
    execute(input: { prompt: { text: string } }): Promise<void>
  }): void
}
type Register = (editor: CommandEditor) => void

test("V2 setup works without an event subscription API", async () => {
  const added: string[] = []
  let disposed = false

  const cleanup = await plugin.setup({
    options,
    command: {
      transform: async (register: Register) => {
        register({
          add(command) {
            added.push(command.name)
          },
        })
        return {
          dispose: async () => {
            disposed = true
          },
        }
      },
    },
  })

  assert.deepEqual(added, ["tts"])
  assert.equal(disposed, false)
  await cleanup()
  assert.equal(disposed, true)
})

test("V2 setup tolerates a minimal context", async () => {
  const cleanup = await plugin.setup({ options })
  await cleanup()
})

test("V1 plugin exposes the expected hooks", async () => {
  const hooks = await plugin.server({} as never, options)
  assert.equal(typeof hooks.event, "function")
  assert.equal(typeof hooks.config, "function")
  assert.equal(typeof hooks["command.execute.before"], "function")
  await (hooks as typeof hooks & { dispose?: () => Promise<void> }).dispose?.()
})

test("V1 command hook consumes tts command prompt parts", async () => {
  const hooks = await plugin.server({} as never, options)
  const parts = [{ type: "text", text: "status" }]
  await hooks["command.execute.before"]!(
    { command: "tts", sessionID: "session", arguments: "status" },
    { parts: parts as unknown as never },
  )
  assert.equal(parts.length, 0)
  await (hooks as typeof hooks & { dispose?: () => Promise<void> }).dispose?.()
})
