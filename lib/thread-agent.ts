// A BB thread's agent, for a call. Requests go to the thread as ordinary
// messages; what the agent does is read from the thread's events.
import type { BbPluginApi } from "@get-bb/plugin-sdk"
import type { Agent, AgentEvent, CallEvent } from "./call.ts"
import type { Turn } from "../provider.ts"

export type SpawnChoice = Omit<Parameters<BbPluginApi["sdk"]["threads"]["spawn"]>[0], "input" | "prompt">

type Input = Extract<NonNullable<Parameters<BbPluginApi["sdk"]["threads"]["send"]>[0]["input"]>[number], { type: "text" }>

// What the agent is told with the user's words, which the user doesn't see: all of it with a talk's first
// message, and that they were spoken with each one after. What they type meanwhile comes without it.
const FIRST_SPOKEN = "The user is talking with you out loud, through Mouthpiece. This message is their speech, transcribed: take spoken forms as they were meant (\"rain dot txt\" is rain.txt). What you write is read aloud to them, and they hear nothing until you write something, so answer in a sentence or two of plain talk before you plan or work. Begin your final message with the answer, in plain sentences: after a long message's opening, the rest is only summed up, and code, file paths and long lists are not read out. Later spoken messages carry a short note that they were spoken."
const SPOKEN = "Spoken through Mouthpiece."
const hidden = (text: string): Input => ({ type: "text", text: `<talk>${text}</talk>`, mentions: [], visibility: "agent-only" })

// How far back a thread is read for its latest messages, 100 events at a time.
const HISTORY_PAGES = 5

interface Hooks {
  /** Tells the client, for it to show. */
  show(event: CallEvent): void
  report(event: AgentEvent): void
  /** The user sent the thread a message. */
  wrote(): void
  /** A new-thread call's first request started its thread. */
  started(threadId: string): void
}

export class ThreadAgent implements Agent {
  threadId: string | null
  readonly who: string
  readonly history: Turn[]
  readonly working: boolean
  private readonly bb: BbPluginApi
  private spawn: SpawnChoice | null
  private readonly hooks: Hooks
  /** The call asked the thread to stop: the turn's end that follows is that, not a reply. */
  private stopping = false
  private closed = false
  /** The agent knows it is being talked with. */
  private told = false
  /** A new thread's first request, while it starts the thread. */
  private starting: Promise<void> | null = null
  /** The last event read, the reads in turn, and the agent's latest message, held until something follows it in the same turn. */
  private afterSeq = 0
  private reading: Promise<void>
  private note: string | null = null

  /** Opens a thread's agent, or one whose first request starts a thread with `spawn`. Throws when the thread doesn't exist. */
  static async open(bb: BbPluginApi, target: { threadId: string } | { spawn: SpawnChoice }, messages: number, hooks: Hooks) {
    if ("spawn" in target) return new ThreadAgent(bb, null, target.spawn, null, [], false, hooks)
    const { threadId } = target
    const history = await latest(bb, threadId, messages).catch(() => [])
    // Read last: whether it is working is followed from here on.
    const thread = await bb.sdk.threads.get({ threadId })
    return new ThreadAgent(bb, threadId, null, thread.title ?? "Untitled", history, ["active", "starting", "stopping"].includes(String(thread.status)), hooks)
  }

  private constructor(bb: BbPluginApi, threadId: string | null, spawn: SpawnChoice | null, title: string | null, history: Turn[], working: boolean, hooks: Hooks) {
    this.bb = bb
    this.threadId = threadId
    this.spawn = spawn
    this.history = history
    this.working = working
    this.hooks = hooks
    this.who = title
      ? `You are a coding agent working in a thread called "${title}".`
      : "You are a coding agent that has no task yet: the first thing the user asks for starts your work."
    this.reading = this.skip()
  }

  /** What the user has picked in the new-thread composer since, for the thread their first words will start. */
  pick(spawn: SpawnChoice | null) {
    if (spawn && this.spawn) this.spawn = spawn
  }

  async send(text: string, steer: boolean) {
    this.stopping = false
    if (!steer) this.hooks.show({ type: "agent", status: "working", request: text })
    try {
      // A request that comes while the first is still starting the thread goes to that thread.
      await this.starting?.catch(() => {})
      const input: Input[] = [{ type: "text", text, mentions: [] }, hidden(this.told ? SPOKEN : FIRST_SPOKEN)]
      if (this.threadId) await this.bb.sdk.threads.send({ threadId: this.threadId, mode: "auto", input })
      else await (this.starting = this.start(input))
      this.told = true
    } catch (error) {
      if (!steer) this.hooks.show({ type: "agent", status: "failed" })
      throw error
    }
  }

  private async start(input: Input[]) {
    const thread = await this.bb.sdk.threads.spawn({ ...this.spawn!, input })
    this.threadId = thread.id
    this.hooks.started(thread.id)
    this.hooks.show({ type: "thread", threadId: thread.id })
  }

  async stop() {
    // Said while the first request still starts the thread.
    await this.starting?.catch(() => {})
    if (!this.threadId) return
    this.stopping = true
    try {
      await this.bb.sdk.threads.stop({ threadId: this.threadId })
    } catch (error) {
      this.stopping = false
      throw error
    }
    this.hooks.show({ type: "agent", status: "done" })
    this.hooks.report({ event: "stopped", text: "" })
  }

  /** The agent stopped to ask the user something. What it wrote and did before that comes first. */
  async asks(text: string) {
    await this.read()
    this.passNote()
    this.hooks.report({ event: "asks", text })
  }

  /** The thread went idle: its turn ended. */
  async idle(reply: string | null) {
    await this.ended()
    if (this.stopping) return void (this.stopping = false)
    this.hooks.show({ type: "agent", status: "done" })
    this.hooks.report({ event: "reply", text: reply ?? "" })
  }

  async failed(error: string | null) {
    await this.ended()
    if (this.stopping) return void (this.stopping = false)
    this.hooks.show({ type: "agent", status: "failed" })
    this.hooks.report({ event: "failed", text: error ?? "" })
  }

  // A turn's end comes after everything in it: what is left of its progress is read first. Its last
  // message is the reply, which comes with the end.
  private async ended() {
    await this.read()
    this.note = null
  }

  close() {
    this.closed = true
  }

  /** What the thread did before the talk is not progress. */
  private async skip() {
    if (!this.threadId) return
    const [latest] = await this.bb.sdk.threads.events.list({ threadId: this.threadId, order: "desc", limit: 1 }).catch(() => [])
    this.afterSeq = latest?.seq ?? 0
  }

  /**
   * The thread has new events: reads the agent's progress in them, one read at a time. That is each tool it starts
   * ("Running command: npm test"), and each message it writes before its last one.
   */
  read() {
    return this.reading = this.reading.then(async () => {
      if (!this.threadId || this.closed) return
      const page = await this.bb.sdk.threads.events.list({ threadId: this.threadId, afterSeq: this.afterSeq, types: ["client/turn/requested", "item/started", "item/completed"] }).catch(() => null)
      for (const event of page ?? []) {
        this.afterSeq = event.seq
        if (this.closed) return
        if ((event.data as { initiator?: string }).initiator === "user") this.hooks.wrote()
        // BB can tell of a step after the user has stopped it.
        if (this.stopping) continue
        // It has a message to work on, which the user may have typed.
        if (event.type === "client/turn/requested") this.hooks.report({ event: "step", text: "" })
        const { item } = event.data as { item?: ProgressItem }
        if (!item) continue
        if (event.type === "item/completed" && item.type === "agentMessage" && item.text?.trim()) {
          this.passNote()
          this.note = item.text.trim()
        } else if (event.type === "item/started" && item.presentation?.label?.pending) {
          this.passNote()
          const label = item.presentation.label.pending
          const title = item.presentation.title
          const step = title ? `${label}: ${title.slice(0, 160)}` : label
          this.hooks.show({ type: "agent", status: "working", step })
          this.hooks.report({ event: "step", text: step })
        }
      }
    })
  }

  private passNote() {
    if (this.note) this.hooks.report({ event: "note", text: this.note })
    this.note = null
  }
}

interface ProgressItem {
  type?: string
  text?: string
  presentation?: { label?: { pending?: string }; title?: string }
}

/** The end of a thread's conversation, oldest first: what the user sent and what the agent wrote, among all that it did. */
async function latest(bb: BbPluginApi, threadId: string, messages: number) {
  const turns: Turn[] = []
  let beforeSeq: number | undefined
  for (let page = 0; page < HISTORY_PAGES && turns.length < messages; page++) {
    const events = await bb.sdk.threads.events.list({ threadId, order: "desc", limit: 100, beforeSeq, types: ["client/turn/requested", "item/completed"] })
    for (const event of events) {
      const data = event.data as { initiator?: string; input?: { type?: string; text?: string; visibility?: string }[]; item?: ProgressItem }
      const user = event.type === "client/turn/requested"
      const text = !user ? (data.item?.type === "agentMessage" ? data.item.text ?? "" : "")
        : data.initiator === "user" ? (data.input ?? []).map((part) => (part.type === "text" && !part.visibility ? part.text ?? "" : "")).join(" ") : ""
      if (text.trim() && turns.length < messages) turns.unshift({ role: user ? "user" : "agent", text: text.trim() })
    }
    if (events.length < 100) break
    beforeSeq = events.at(-1)!.seq
  }
  return turns
}

/** A new-thread composer's picks, as the client sent them. BB validates the spawn itself; this only keeps the fields a composer can pick. */
export function parseSpawn(picks: unknown): SpawnChoice | null {
  if (!picks || typeof picks !== "object") return null
  const p = picks as Record<string, unknown>
  if (typeof p.projectId !== "string") return null
  const pick = (key: string) => (p[key] === undefined ? {} : { [key]: p[key] })
  return {
    projectId: p.projectId,
    environment: (p.environment ?? { type: "project-default" }) as SpawnChoice["environment"],
    ...pick("providerId"), ...pick("model"), ...pick("reasoningLevel"), ...pick("serviceTier"), ...pick("permissionMode"),
  } as SpawnChoice
}
