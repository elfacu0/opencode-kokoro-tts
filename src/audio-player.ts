import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { rm } from "node:fs/promises"
import { connect } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

export class AudioPlayerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AudioPlayerError"
  }
}

export interface AudioPlayer {
  play(file: string, signal?: AbortSignal): Promise<void>
  stop(): void
  pause(): Promise<boolean>
  resume(): Promise<boolean>
  isAvailable(): boolean
  dispose(): void
}

export class MpvAudioPlayer implements AudioPlayer {
  private process?: ChildProcess
  private currentAbort?: AbortController
  private socketPath?: string
  private unavailable = false

  private readonly command: string
  private readonly args: string[]

  constructor(command = "mpv", args: string[] = []) {
    this.command = command
    this.args = args
  }

  isAvailable(): boolean {
    return !this.unavailable
  }

  async play(file: string, signal?: AbortSignal): Promise<void> {
    if (this.unavailable) throw new AudioPlayerError(`${this.command} is unavailable`)

    this.stop()
    const socketPath = this.makeSocketPath()
    this.socketPath = socketPath
    const controller = new AbortController()
    this.currentAbort = controller

    const onExternalAbort = () => this.stop()
    if (signal) {
      if (signal.aborted) this.stop()
      else signal.addEventListener("abort", onExternalAbort, { once: true })
    }

    return new Promise<void>((resolve, reject) => {
      const args = [
        "--no-terminal",
        "--really-quiet",
        `--input-ipc-server=${socketPath}`,
        "--force-window=no",
        ...this.args,
        file,
      ]
      const child = spawn(this.command, args, { stdio: ["ignore", "ignore", "pipe"] })
      this.process = child
      child.stderr?.on("data", () => {})

      let settled = false
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        if (signal) signal.removeEventListener("abort", onExternalAbort)
        if (this.currentAbort === controller) this.currentAbort = undefined
        if (this.process === child) this.process = undefined
        this.removeSocket(socketPath)
        if (error) reject(error)
        else resolve()
      }

      controller.signal.addEventListener(
        "abort",
        () => {
          void this.sendCommand(["quit"])
          child.kill("SIGTERM")
        },
        { once: true },
      )
      child.once("error", (error) => {
        this.unavailable = true
        finish(new AudioPlayerError(`${this.command} failed to start: ${error.message}`))
      })
      child.once("exit", (code) => {
        finish(code === 0 || code === null ? undefined : new AudioPlayerError(`${this.command} exited with code ${code}`))
      })
    })
  }

  stop(): void {
    const child = this.process
    const controller = this.currentAbort
    this.process = undefined
    this.currentAbort = undefined
    if (controller && !controller.signal.aborted) controller.abort()
    if (child && !child.killed) child.kill("SIGTERM")
    this.removeSocket(this.socketPath)
    this.socketPath = undefined
  }

  async pause(): Promise<boolean> {
    return this.sendCommand(["set_property", "pause", true])
  }

  async resume(): Promise<boolean> {
    return this.sendCommand(["set_property", "pause", false])
  }

  dispose(): void {
    this.stop()
    this.unavailable = false
  }

  private makeSocketPath(): string {
    const id = `kokoro-tts-${process.pid}-${randomUUID()}`
    return process.platform === "win32" ? `\\\\.\\pipe\\${id}` : join(tmpdir(), id + ".sock")
  }

  private removeSocket(socketPath?: string): void {
    if (!socketPath || process.platform === "win32") return
    void rm(socketPath, { force: true }).catch(() => {})
  }

  private async sendCommand(command: unknown[]): Promise<boolean> {
    const socketPath = this.socketPath
    if (!socketPath || !this.process) return false

    return new Promise<boolean>((resolve) => {
      const socket = connect(socketPath)
      let settled = false
      const finish = (value: boolean) => {
        if (settled) return
        settled = true
        socket.destroy()
        resolve(value)
      }

      socket.setTimeout(1000, () => finish(false))
      socket.once("connect", () => socket.write(JSON.stringify({ command }) + "\n"))
      socket.once("data", (data) => finish(data.toString().includes('"error":"success"')))
      socket.once("error", () => finish(false))
      socket.once("close", () => finish(false))
    })
  }
}
