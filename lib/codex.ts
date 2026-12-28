// A JSON-RPC client for `codex app-server` over stdio, and the one shared app-server every call uses.
import type { ChildProcessWithoutNullStreams } from "node:child_process"
import { mkdtempSync, rm } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { experimental_spawnHostProcess as spawn } from "@get-bb/plugin-sdk/process"

// The version in package.json, which the plugin is built with.
import { version } from "../package.json"
import { SetupError } from "./voice.ts"

type Notice = (method: string, params: Record<string, unknown>) => void

// Features the voice session never needs. Fewer moving parts, nothing it could act with.
const DISABLED = ["hooks", "apps", "plugins", "memories", "multi_agent", "shell_tool", "shell_snapshot"]

const MISSING = "Codex CLI not found on the computer that runs BB. Install it there and run codex login, or pick another voice provider in Mouthpiece's settings."
/** Codex or ChatGPT's voice no longer works the way Mouthpiece expects, or Codex is from before it did. */
export const MISMATCH = "This version of Codex doesn't work with Mouthpiece. Update both, then try again."
export const STOPPED = "Codex stopped. Try again. If it keeps happening, update Codex."

export class CodexAppServer {
  readonly cwd = mkdtempSync(join(tmpdir(), "bb-mouthpiece-"))
  private child: ChildProcessWithoutNullStreams
  private next = 0
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  private ended = false
  readonly done: Promise<void>

  constructor(notice: Notice) {
    const args = ["app-server", "--listen", "stdio://"]
    for (const feature of DISABLED) args.push("--disable", feature)
    this.child = spawn("codex", args, { cwd: this.cwd, stdio: "pipe", windowsHide: true })
    this.child.stderr.resume()
    this.child.stdin.on("error", () => {})
    this.child.on("error", (error: NodeJS.ErrnoException) => {
      this.end(error.code === "ENOENT" ? new SetupError(MISSING) : new SetupError(`Codex couldn't start (${error.message}). Check that the codex command works in a terminal.`))
    })
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      let msg: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code?: number; message?: string } }
      try { msg = JSON.parse(line) } catch { return }
      if (msg.method && msg.id != null) {
        // The voice session has no tools, approvals or credential prompts to answer.
        this.write({ id: msg.id, error: { code: -32601, message: "Not supported by Mouthpiece" } })
      } else if (msg.method) {
        notice(msg.method, msg.params ?? {})
      } else if (msg.id != null) {
        const waiting = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        // An app-server that has no such method, or wants something else in it, can't read the request.
        if (msg.error) waiting?.reject(msg.error.code === -32601 || msg.error.message?.startsWith("Invalid request:") ? new SetupError(MISMATCH) : new Error(`Codex returned an error (${msg.error.message ?? "no reason given"}). Try again.`))
        else waiting?.resolve(msg.result)
      }
    })
    this.done = new Promise((resolve) => this.child.once("close", () => { this.end(); resolve() }))
  }

  private end(error = new Error(STOPPED)) {
    if (this.ended) return
    this.ended = true
    for (const waiting of this.pending.values()) waiting.reject(error)
    this.pending.clear()
    // Windows can hold on to it for a moment.
    rm(this.cwd, { recursive: true, force: true, maxRetries: 5 }, () => {})
  }

  private write(message: object) {
    if (this.ended) throw new Error(STOPPED)
    this.child.stdin.write(JSON.stringify(message) + "\n")
  }

  call<T = unknown>(method: string, params: object, timeoutMs = 15_000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = ++this.next
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error("Codex didn't respond. Try again. If it keeps happening, update Codex."))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value as T) },
        reject: (error) => { clearTimeout(timer); reject(error) },
      })
      try { this.write({ id, method, params }) } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error) }
    })
  }

  async start() {
    await this.call("initialize", {
      clientInfo: { name: "bb_mouthpiece", title: "Mouthpiece", version },
      capabilities: { experimentalApi: true },
    })
    this.write({ method: "initialized", params: {} })
    const { account } = await this.call<{ account: { type: string } | null }>("account/read", { refreshToken: false })
    if (account?.type !== "chatgpt") throw new SetupError("Codex isn't signed in with ChatGPT. Run codex login on the computer that runs BB, or pick another voice provider in Mouthpiece's settings.")
  }

  get alive() { return !this.ended }

  close() {
    if (this.ended) return this.done
    this.child.stdin.end()
    const timers = [setTimeout(() => this.kill("SIGTERM"), 1_000), setTimeout(() => this.kill("SIGKILL"), 4_000)]
    return this.done.finally(() => timers.forEach(clearTimeout))
  }

  // On Windows the child is a shell that Codex runs in, so both are ended.
  private kill(signal: NodeJS.Signals) {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(this.child.pid), "/t", "/f"]).on("error", () => {})
    else this.child.kill(signal)
  }
}

const IDLE_MS = 10 * 60_000

type ThreadListener = (method: string, params: Record<string, unknown>) => void

// One shared app-server for every call. Started when first needed, stopped once
// nothing has asked for it for a while. Notifications go to the thread's call.
export class CodexHost {
  private server: CodexAppServer | null = null
  private starting: Promise<CodexAppServer> | null = null
  private listeners = new Map<string, ThreadListener>()
  private idle: ReturnType<typeof setTimeout> | null = null

  async get(): Promise<CodexAppServer> {
    this.hold()
    try {
      if (this.starting) return await this.starting
      if (this.server?.alive) return this.server
      return await (this.starting = this.spawn().finally(() => { this.starting = null }))
    } finally {
      this.release()
    }
  }

  private async spawn() {
    const server = new CodexAppServer((method, params) => {
      const threadId = typeof params.threadId === "string" ? params.threadId : null
      if (threadId) this.listeners.get(threadId)?.(method, params)
    })
    // Kept while it starts too, so that closing finds it.
    this.server = server
    server.done.then(() => { if (this.server === server) this.server = null })
    try {
      await server.start()
    } catch (error) {
      // It takes a while to close, and is no use to whoever asks meanwhile.
      this.server = null
      void server.close()
      throw error
    }
    return server
  }

  listen(threadId: string, listener: ThreadListener) {
    this.listeners.set(threadId, listener)
    this.hold()
    return () => {
      this.listeners.delete(threadId)
      this.release()
    }
  }

  /** A session couldn't start: the next one gets a new app-server, since the user may update Codex or sign in again before it. */
  renew() {
    if (!this.listeners.size) void this.close()
  }

  private hold() {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
  }

  private release() {
    if (this.listeners.size) return
    this.hold()
    this.idle = setTimeout(() => void this.close(), IDLE_MS)
  }

  async close() {
    this.hold()
    const server = this.server
    this.server = null
    await server?.close()
  }
}
