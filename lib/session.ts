// The call in this window, if any. One at a time: starting another ends it.
import { useSyncExternalStore } from "react"
import { toast } from "sonner"
import { audioProblem, startAudio, type CallAudio } from "./audio"
import type { CallEvent } from "./call"
import { pickedIndicator } from "./indicators"
import { SILENCE } from "./sound"

export interface CallState {
  /** The thread the call talks to; null until a call from the new-thread composer starts one. */
  threadId: string | null
  /** The new-thread composer the call started from, if it did. */
  composerKey: string | null
  /** A thread the user's first words just started, and the composer they came from, for the UI to open. */
  started: { threadId: string; composerKey: string | null } | null
  phase: "idle" | "connecting" | "live"
  muted: boolean
  /** What the user is saying that the agent hasn't been given yet, live. */
  heard: string
  /** The voice's current or last line. */
  voice: { text: string; done: boolean } | null
  /** How many composers show this call. With none on screen, the sidebar does. */
  shown: number
  agent: "idle" | "working" | "done" | "failed"
}

const IDLE: CallState = { threadId: null, composerKey: null, started: null, phase: "idle", muted: false, heard: "", voice: null, shown: 0, agent: "idle" }

let state = IDLE
let audio: CallAudio | null = null
let socket: WebSocket | null = null
/** The new-thread composer's picks, as they are now. */
let spawn: Record<string, unknown> | null = null
let attempts = 0
const listeners = new Set<() => void>()

function set(patch: Partial<CallState>) {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

export function useCall() {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    () => state,
  )
}

export const currentCall = () => state

export function levels() {
  return audio?.levels ?? { mic: 0, voice: 0 }
}

export function sounds() {
  return audio?.sounds ?? { you: SILENCE, voice: SILENCE }
}

export const isOn = (call: CallState) => call.phase !== "idle"

/** A thread to call, or a new-thread composer whose picks start one with the first request. */
export type CallTarget =
  | { threadId: string }
  | { composerKey: string; spawn: Record<string, unknown> & { projectId: string } }

export async function startCall(target: CallTarget) {
  endCall()
  windows.postMessage("talking")
  const threadId = "threadId" in target ? target.threadId : null
  const composerKey = "composerKey" in target ? target.composerKey : null
  spawn = "spawn" in target ? target.spawn : null
  set({ ...IDLE, threadId, composerKey, shown: state.shown, phase: "connecting" })
  const attempt = ++attempts
  let opened: CallAudio
  try {
    opened = await startAudio(
      (pcm) => { if (socket?.readyState === WebSocket.OPEN) socket.send(pcm) },
      () => { if (attempt === attempts && isOn(state)) finish("The microphone was disconnected. Check it, then start talking again.") },
    )
  } catch (error) {
    if (attempt === attempts && state.phase === "connecting") finish(audioProblem(error))
    return
  }
  if (attempt !== attempts || state.phase !== "connecting") return opened.stop()
  audio = opened
  // Muted while the microphone was still opening.
  audio.setMuted(state.muted)

  const url = new URL("/api/v1/plugins/mouthpiece/http/call", location.href)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  const ws = new WebSocket(url)
  ws.binaryType = "arraybuffer"
  socket = ws
  // The call's first message says who it is with. See PROTOCOL.md.
  ws.onopen = () => {
    const agent = threadId ? { kind: "thread", threadId } : { kind: "new-thread", spawn }
    ws.send(JSON.stringify({ type: "start", protocol: 1, agent, locale: navigator.language }))
  }
  ws.onmessage = (message) => {
    const event = typeof message.data === "string" ? JSON.parse(message.data) as CallEvent : null
    // Stopped, but what the user said has still started a thread: they go there as if they had sent it.
    if (event?.type === "thread" && (socket === ws || !isOn(state))) set({ started: { threadId: event.threadId, composerKey } })
    if (socket !== ws) return
    if (event) on(event)
    else audio?.play(message.data)
  }
  // Mouthpiece says when a call ends. A connection that closes without is one that was lost.
  ws.onclose = () => {
    if (socket !== ws) return
    finish(state.phase === "connecting"
      ? "Couldn't reach Mouthpiece. Check that BB is running and Mouthpiece is on, then try again."
      : "Lost the connection to Mouthpiece. Check that BB is running, then start talking again.")
  }
}

/** The new-thread composer the call started from has other picks now. */
export function repick(picks: Record<string, unknown>) {
  if (JSON.stringify(picks) === JSON.stringify(spawn)) return
  spawn = picks
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "spawn", spawn }))
}

// One call at a time in all of BB's windows: they would all hear the user.
const windows = new BroadcastChannel("bb-plugin-mouthpiece")
windows.onmessage = () => {
  if (!isOn(state)) return
  endCall()
  toast("Stopped talking here because you started in another window")
}

/** Stops talking. Mouthpiece closes the connection once the user's last words are with the agent, or right away with `drop`: they are not to reach it. */
export function endCall(drop = false) {
  if (!isOn(state)) return
  const ending = socket
  if (ending?.readyState === WebSocket.OPEN) {
    ending.send(JSON.stringify({ type: "end", drop }))
    socket = null
  }
  finish(null)
}

export function toggleMute() {
  const muted = !state.muted
  audio?.setMuted(muted)
  set({ muted })
}

/** A composer started or stopped showing the call. */
export function show(delta: 1 | -1) {
  set({ shown: state.shown + delta })
}

/** The UI opened the thread the call started. */
export function opened() {
  set({ started: null })
}

function on(event: CallEvent) {
  switch (event.type) {
    case "phase":
      if (event.phase === "ended") {
        finish(event.error ?? null)
        if (event.reason === "quiet") toast("Stopped talking because you were quiet for a while")
        return
      }
      if (event.phase === "live" && state.phase !== "live") audio?.started(pickedIndicator().sounds?.start)
      return set({ phase: event.phase })
    case "heard":
      return set({ heard: event.text })
    case "voice":
      return set({ voice: { text: event.text, done: event.done } })
    case "agent":
      return set({ agent: event.status })
    case "flush":
      return audio?.flush()
    case "thread":
      return set({ threadId: event.threadId })
  }
}

function finish(error: string | null) {
  const ws = socket
  socket = null
  ws?.close()
  // Silent if you never heard it start.
  if (state.phase === "live") audio?.stopped(pickedIndicator().sounds?.stop)
  else audio?.stop()
  audio = null
  set({ ...IDLE, shown: state.shown, started: state.started })
  if (error) toast.error(error)
}
