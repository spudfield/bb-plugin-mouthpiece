// Mouthpiece: back-and-forth voice with an agent. Any client that can stream a
// microphone talks through /call (see PROTOCOL.md): BB's composer, for a
// thread's agent, or a client that reaches its own agent.
// The voice comes from a provider, Mouthpiece's own or another plugin's. See
// lib/call.ts for the talk itself and provider.ts for what a provider is.
import type { BbPluginApi, ExperimentalPluginWebSocket as Socket } from "@get-bb/plugin-sdk"
import { AGENT_EVENTS, Call, UPDATES, type Agent, type AgentEvent, type CallEvent } from "./lib/call.ts"
import { CODEX, provideCodex } from "./lib/providers/codex.ts"
import { GeminiSettings, provideGemini, THINKING } from "./lib/providers/gemini.ts"
import { spokenNote } from "./lib/spoken.ts"
import { parseSpawn, ThreadAgent } from "./lib/thread-agent.ts"
import { problem } from "./lib/voice.ts"
import { providers, type Offered, type Turn, type VoiceProvider } from "./provider.ts"

const PROTOCOL = 1
const START_WAIT_MS = 15_000
// A voice provider that hasn't said how it is by then isn't waited for.
const STATUS_MS = 20_000
// How many of the latest messages with an agent its voice is given as talking starts.
const HISTORY = 8

/** A talk, and the BB thread's agent in it, when it has one. */
type Talk = { call: Call; thread: ThreadAgent | null }

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    updates: {
      type: "select",
      label: "Spoken updates",
      description: "How many of the agent's progress messages you hear while it works. You always hear its answers and questions.",
      options: [...UPDATES],
      experimental_optionLabels: { none: "None", some: "Every 20s max", all: "All of them" },
      default: "some",
    },
    instructions: {
      type: "string",
      experimental_multiline: true,
      label: "Custom instructions",
      description: "Tell the voice how to talk, for example \"Read long answers in full. Dry and a bit grumpy.\" This goes to the voice, not the agent.",
      default: "",
    },
    idleMinutes: {
      type: "number",
      label: "Idle timeout",
      description: "Hangs up after this many minutes with nobody speaking while the agent is NOT working. 0 means never.",
      default: 5,
    },
    awayMinutes: {
      type: "number",
      label: "Timeout when working",
      description: "Hangs up after this many minutes without a word from you, even while the agent works. 0 means never.",
      default: 30,
    },
  })

  // For questions about Mouthpiece, and for adding to it. That it is being talked with, an agent is told as it happens: see lib/thread-agent.ts.
  bb.agents.configure(() => ({ tools: [], skills: ["mouthpiece", "extend-mouthpiece"] }))

  const log = (message: string) => bb.log.warn(message)
  provideCodex(bb)
  const gemini = new GeminiSettings(bb)
  provideGemini(bb, gemini)
  // ChatGPT until the user picks another. Never in place of the one they picked: that would send their voice where they didn't choose.
  const chosen = async () => {
    const saved = await bb.storage.kv.get<{ id: string; name: string }>("provider")
    const id = saved?.id ?? CODEX, provider = providers().get(id)
    return { id, name: provider?.name ?? saved?.name ?? id, provider }
  }
  const calls = new Set<Call>()
  /** One call per thread: a new one replaces the old. */
  const threadCalls = new Map<string, { call: Call; agent: ThreadAgent }>()

  bb.events.on("experimental_thread.events", ({ thread }) => void threadCalls.get(thread.id)?.agent.read())
  bb.events.on("thread.idle", ({ thread, lastAssistantText }) => void threadCalls.get(thread.id)?.agent.idle(lastAssistantText ?? null))
  // The thread's agent stopped to ask the user something: the voice says so. They answer it in the thread.
  bb.events.on("interaction.pending", ({ thread, interaction }) => {
    const payload = interaction.payload as { kind?: string; title?: string; questions?: { prompt?: string }[] }
    const asked = payload.kind === "user_question" ? (payload.questions ?? []).map((question) => question.prompt ?? "").join(" ").trim() : payload.kind === "approval" ? "" : payload.title ?? ""
    void threadCalls.get(thread.id)?.agent.asks(payload.kind === "approval" ? "I need your approval to continue." : `${asked || "I need something from you."} You can answer in the thread.`)
  })
  bb.events.on("thread.failed", ({ thread, error }) => void threadCalls.get(thread.id)?.agent.failed(error ?? null))
  bb.events.on("thread.archived", ({ thread }) => void threadCalls.get(thread.id)?.call.end("The thread was archived."))
  bb.events.on("thread.deleted", ({ thread }) => void threadCalls.get(thread.id)?.call.end("The thread was deleted."))

  // The voices the user starred, one entry each. What counts is the provider's list: a star for a voice that is gone
  // does nothing, and works again if the voice comes back.
  const starKey = (provider: string, voice = "") => `star:${provider}:${voice}`

  // A provider's voices, and the one the user chose in Mouthpiece's settings, kept for each provider since each has its own.
  const choices = async (provider: VoiceProvider, locale: unknown) => {
    const { voices, voice } = await within(STATUS_MS, provider.status(typeof locale === "string" ? locale : undefined), `${provider.name} isn't responding. Try again, or pick another voice provider in Mouthpiece's settings.`)
    const chosen = await bb.storage.kv.get<string>(`voice:${provider.id}`)
    const known = (id: string) => voices.some((voice) => voice.id === id)
    const stars = new Set(await bb.storage.kv.list(starKey(provider.id)))
    return {
      voices: voices.map((voice) => ({ ...voice, starred: stars.has(starKey(provider.id, voice.id)) })),
      voice: chosen && known(chosen) ? chosen : voice,
    }
  }
  // What the user picks in Mouthpiece's settings: a provider, or one of its voices.
  bb.http.route("POST", "/choose", async (c) => {
    const { provider: id, voice, locale } = await c.req.json().catch(() => ({})) as { provider?: unknown; voice?: unknown; locale?: unknown }
    const provider = typeof id === "string" ? providers().get(id) : null
    if (!provider) return c.json({ error: "That voice provider is no longer available." }, 400)
    if (voice === undefined) await bb.storage.kv.set("provider", { id: provider.id, name: provider.name })
    if (typeof voice === "string") {
      // The provider's own choice isn't kept, so it is still followed when it changes, as when the user picks another voice in ChatGPT.
      if (voice === (await provider.status(typeof locale === "string" ? locale : undefined)).voice) await bb.storage.kv.delete(`voice:${provider.id}`)
      else await bb.storage.kv.set(`voice:${provider.id}`, voice)
    }
    return c.json({ ok: true })
  })

  // A few seconds of a voice, which the browser then keeps: one may have been made for this.
  bb.http.route("GET", "/sample", async (c) => {
    const provider = providers().get(c.req.query("provider") ?? ""), voice = c.req.query("voice")
    if (!provider?.sample || !voice) return c.json({ error: "This voice has no sample." }, 400)
    try {
      const sound = await within(STATUS_MS, provider.sample(voice), `${provider.name} isn't responding. Try again.`)
      return new Response(new Uint8Array(sound), { headers: { "content-type": "application/octet-stream", "cache-control": "private, max-age=604800" } })
    } catch (error) { return c.json({ error: problem(error) }, 502) }
  })

  bb.http.route("POST", "/star", async (c) => {
    const { provider, voice, starred } = await c.req.json().catch(() => ({})) as { provider?: unknown; voice?: unknown; starred?: unknown }
    if (typeof provider !== "string" || typeof voice !== "string" || !voice) return c.json({ error: "That isn't a voice." }, 400)
    if (starred) await bb.storage.kv.set(starKey(provider, voice), true)
    else await bb.storage.kv.delete(starKey(provider, voice))
    return c.json({ ok: true })
  })

  // Gemini's own settings. The key itself is never sent back.
  bb.http.route("GET", "/gemini", async (c) => c.json({ hasKey: !!gemini.key(), thinking: await gemini.thinking() }))
  bb.http.route("POST", "/gemini", async (c) => {
    const { key, thinking } = await c.req.json().catch(() => ({})) as { key?: unknown; thinking?: unknown }
    if (typeof key === "string") gemini.setKey(key)
    const level = THINKING.find((level) => level === thinking)
    if (level) await gemini.setThinking(level)
    return c.json({ hasKey: !!gemini.key(), thinking: await gemini.thinking() })
  })

  // The indicator the user picked in Mouthpiece's settings: see indicator.ts. Null until they pick one.
  bb.http.route("GET", "/indicator", async (c) => c.json({ indicator: await bb.storage.kv.get<string>("indicator") ?? null }))
  bb.http.route("POST", "/indicator", async (c) => {
    const { indicator } = await c.req.json().catch(() => ({})) as { indicator?: unknown }
    if (typeof indicator !== "string") return c.json({ error: "That isn't an indicator." }, 400)
    await bb.storage.kv.set("indicator", indicator)
    return c.json({ ok: true })
  })

  // Whether talking could start now, and the voices it may ask for.
  bb.http.route("GET", "/status", async (c) => {
    const { id, name, provider } = await chosen()
    const named = ({ id, name, pluginId }: Offered) => ({ id, name, pluginId })
    // The built-in one first, then by name.
    const all = [...providers().values()].map(named).sort((a, b) => Number(b.id === CODEX) - Number(a.id === CODEX) || a.name.localeCompare(b.name))
    const from = { protocol: PROTOCOL, talking: calls.size, provider: { id, name, pluginId: provider?.pluginId }, providers: all, samples: !!provider?.sample }
    try {
      if (!provider) throw new Error(off(name))
      return c.json({ ...from, available: true, problem: null, ...await choices(provider, c.req.query("locale")) })
    } catch (error) {
      return c.json({ ...from, available: false, problem: problem(error), voices: [], voice: null })
    }
  })

  bb.http.experimental_websocket("/call", () => {
    let talk: Talk | null = null
    let reportsFromClient = false
    let started = false
    let closed = false
    /** What the client sent while the talk was being set up. */
    const early: Record<string, unknown>[] = []
    const take = ({ call, thread }: Talk, message: Record<string, unknown>) => {
      if (message.type === "end") {
        if (message.drop === true) call.drop()
        void call.end()
      }
      else if (message.type === "agent" && reportsFromClient) report(call, message)
      else if (message.type === "spawn") thread?.pick(parseSpawn(message.spawn))
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    return {
      onOpen(socket) {
        timer = setTimeout(() => { if (!started) refuse(socket, "Talking didn't start. Try again.") }, START_WAIT_MS)
      },
      async onMessage(socket, data) {
        if (!started) {
          started = true
          if (timer) clearTimeout(timer)
          const start = typeof data === "string" ? parse(data) : null
          if (start?.type !== "start") return void refuse(socket, "The first message must be a start message.")
          reportsFromClient = (start.agent as { kind?: string } | undefined)?.kind === "client"
          const opened = await open(socket, start).catch((error) => refuse(socket, problem(error)))
          if (!opened) return
          talk = opened
          for (const message of early) take(talk, message)
          if (closed) void talk.call.end()
          return
        }
        if (typeof data !== "string") return talk?.call.audio(data)
        const message = parse(data)
        if (!message) return
        if (talk) take(talk, message)
        else early.push(message)
      },
      onClose() {
        closed = true
        if (timer) clearTimeout(timer)
        void talk?.call.end()
      },
    }
  })

  // Sets up the call a start message asks for, or refuses it.
  async function open(socket: Socket, start: Record<string, unknown>): Promise<Talk | null> {
    const send = (event: CallEvent) => { if (socket.readyState === 1) socket.send(JSON.stringify(event)) }
    const target = (start.agent ?? {}) as Record<string, unknown>
    const [{ name: chosenName, provider }, { updates, instructions, idleMinutes, awayMinutes }] = await Promise.all([chosen(), settings.get()])
    if (start.protocol !== PROTOCOL) return refuse(socket, "This app and Mouthpiece are from versions that don't work together. Update both.")
    if (!provider) return refuse(socket, off(chosenName))
    // A provider that can't start now says why here, and that is what the client is told. It can take a while,
    // so it comes before the thread is read: what the agent does from then on is followed.
    const known = await choices(provider, start.locale)
    let call: Call | null = null
    let agent: Agent
    let thread: ThreadAgent | null = null
    if (target.kind === "client") {
      const name = typeof target.name === "string" ? target.name.trim() : ""
      const about = typeof target.about === "string" ? target.about.trim() : ""
      let told = false
      agent = {
        who: [name ? `You are an agent called ${name}.` : "You are an agent.", about].filter(Boolean).join(" "),
        history: turns(target.history).slice(-HISTORY),
        working: target.working === true,
        send: async (text, steer) => {
          send({ type: "request", text, note: spokenNote(told), steer })
          told = true
        },
        stop: async () => send({ type: "stop" }),
      }
    } else if (target.kind === "thread" || target.kind === "new-thread") {
      const spawn = target.kind === "new-thread" ? parseSpawn(target.spawn) : null
      if (target.kind === "new-thread" && !spawn) return refuse(socket, "Pick a project first.")
      const hooks = {
        show: send,
        report: (event: AgentEvent) => call?.report(event),
        wrote: () => call?.wrote(),
        started: (threadId: string) => { if (call && call.phase !== "ended") threadCalls.set(threadId, { call, agent: thread! }) },
      }
      try {
        thread = await ThreadAgent.open(bb, spawn ? { spawn } : { threadId: String(target.threadId) }, HISTORY, hooks)
      } catch {
        return refuse(socket, "Couldn't open that thread. It may have been deleted. Try another thread.")
      }
      agent = thread
    } else {
      return refuse(socket, "Mouthpiece is out of date for this. Update it in BB.")
    }

    // A voice belongs to its provider. One the provider doesn't have, as when the user changed providers, gets the
    // one the user chose.
    const wanted = known.voices.find(({ id }) => id === start.voice)?.id ?? known.voice
    const made = call = new Call({
      provider,
      voice: wanted,
      instructions: instructions.trim(),
      quietMs: Math.max(0, idleMinutes) * 60_000,
      awayMs: Math.max(0, awayMinutes) * 60_000,
      updates: UPDATES.find((each) => each === updates) ?? "some",
      agent,
      log,
      client: {
        event: send,
        audio: (pcm) => { if (socket.readyState === 1) socket.send(pcm) },
        close: () => {
          calls.delete(made)
          thread?.close()
          if (thread?.threadId && threadCalls.get(thread.threadId)?.call === made) threadCalls.delete(thread.threadId)
          if (socket.readyState === 1) socket.close(1000, "call ended")
        },
      },
    })
    calls.add(made)
    if (thread?.threadId) {
      // A thread has one call: this one takes its place before the other is ended, so two starts can't both stay.
      const before = threadCalls.get(thread.threadId)
      threadCalls.set(thread.threadId, { call: made, agent: thread })
      await before?.call.end("Stopped because you started talking with this thread somewhere else.")
    }
    send({ type: "phase", phase: "connecting" })
    made.start()
    return { call: made, thread }
  }

  // Runs before the ChatGPT provider's own, which closes what these use. BB has closed the clients' sockets by now.
  bb.onDispose(async () => { await Promise.all([...calls].map((call) => call.end())) })
}

const off = (provider: string) => `${provider}, the voice provider you picked, is off. Turn its plugin on, or pick another in Mouthpiece's settings.`

/** What `work` comes to, or an error that says `late` when it takes longer than this. */
function within<T>(ms: number, work: Promise<T>, late: string) {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(late)), ms) })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

function refuse(socket: Socket, error: string) {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify({ type: "phase", phase: "ended", error } satisfies CallEvent))
    socket.close(1008, "refused")
  }
  return null
}

// The conversation a client agent has had, as the client sent it.
function turns(sent: unknown): Turn[] {
  if (!Array.isArray(sent)) return []
  return sent.flatMap((turn): Turn[] => {
    const { role, text } = (turn ?? {}) as Record<string, unknown>
    return (role === "user" || role === "agent") && typeof text === "string" ? [{ role, text }] : []
  })
}

// What a client agent reports it did.
function report(call: Call, message: Record<string, unknown>) {
  const event = AGENT_EVENTS.find((name) => name === message.event)
  if (event) call.report({ event, text: typeof message.text === "string" ? message.text : "" })
}

function parse(data: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(data)
    return value && typeof value === "object" ? value : null
  } catch {
    return null
  }
}
