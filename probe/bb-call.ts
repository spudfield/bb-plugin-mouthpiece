// Calls through the installed plugin over the protocol (PROTOCOL.md), with
// recorded speech as the microphone.
//
//   node probe/bb-call.ts thread <threadId>   ask a thread's agent probe/q.wav's question
//   node probe/bb-call.ts client              a client agent: answers a request with a note, then a reply
//                                             (ASKS=1: and asks the user something in between)
//   node probe/bb-call.ts stop <stop.wav> [then.wav]
//                                             a client agent that holds its request: says "Stop." once it arrives,
//                                             then the other recording
//   node probe/bb-call.ts two [cove] [maple]  two client calls at once with these voices, each reply's pitch,
//                                             then an unsolicited reply on one and an ask on the other
//   node probe/bb-call.ts long [times] [first]  a client agent that answers at length: how much of each answer is heard
//
// Q=path plays another question. VOICE=id goes in the start message.
import { call, log, pitch, speech, type Talk, type TalkEvent } from "./client.ts"
import { words } from "../lib/voice.ts"

const [mode, ...args] = process.argv.slice(2)
const question = () => speech(process.env.Q ?? new URL("./q.wav", import.meta.url))
const extra = process.env.VOICE ? { voice: process.env.VOICE } : {}
const isLive = (event: TalkEvent) => event.type === "phase" && event.phase === "live"
const spokenDone = (event: TalkEvent) => event.type === "voice" && event.done === true
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const ANSWER = "There are forty-two files in the project, and the newest is notes dot txt."

/** A client agent that answers each request with a note, then a reply, after a few seconds. With ASKS set, it asks the user something on the way. */
function answering(event: TalkEvent, talk: Talk) {
  if (event.type !== "request" || event.steer) return
  setTimeout(() => talk.send({ type: "agent", event: "note", text: "Counting the files now." }), 1_500)
  if (process.env.ASKS) setTimeout(() => talk.send({ type: "agent", event: "asks", text: "Should I count the hidden files too?" }), 3_000)
  setTimeout(() => talk.send({ type: "agent", event: "reply", text: ANSWER }), process.env.ASKS ? 12_000 : 4_000)
}

/** Waits for the voice's next finished line that comes after its audio began at `from`, and returns its pitch. */
async function spoken(talk: Talk, match: (text: string) => boolean, timeoutMs = 30_000) {
  const from = talk.received()
  const line = await talk.next((event) => spokenDone(event) && match(String(event.text)), timeoutMs)
  await wait(1_000)
  return { text: String(line.text), pitch: pitch(talk.samples(from)) }
}

const LONG = [
  "It's done. The parser is one file now, right next to the lexer, cut out of the old module. The tests sit under it and the docs point at it from all four pages, so it's a tidy little package.",
  "Sure. The server is up, with the new cache in front of it. There's a backup from this morning, two jobs waiting in the queue, and a disk that is nearly full but hasn't complained yet. It's nearly the end of the day, so I'd clear some space soon.",
  "I moved the photos, but only half of them. The other half needs more space. I could compress the old ones, which takes about five minutes, or delete the copies, which is quicker but messier. Which would you like?",
]

const agent = { kind: "client", name: "Aria", about: "Aria is a helper who looks after the user's files and servers." }

try {
  if (mode === "thread") {
    const talk = call("thread", { type: "start", protocol: 1, agent: { kind: "thread", threadId: args[0] }, ...extra })
    await talk.next(isLive)
    await talk.say(question())
    await talk.next((event) => event.type === "agent" && (event.status === "done" || event.status === "failed"), 120_000)
    await talk.next(spokenDone, 30_000)
    await talk.end()
  } else if (mode === "client") {
    const talk = call("client", { type: "start", protocol: 1, agent, ...extra }, answering)
    await talk.next(isLive)
    const asked = talk.next((event) => event.type === "request")
    await talk.say(question())
    await asked
    const line = await spoken(talk, (text) => /forty|42/i.test(text))
    log("the voice said:", line.text)
    await talk.end()
  } else if (mode === "stop") {
    const talk = call("stop", { type: "start", protocol: 1, agent, ...extra }, (event, talk) => {
      if (event.type === "stop") setTimeout(() => talk.send({ type: "agent", event: "stopped", text: "" }), 500)
    })
    await talk.next(isLive)
    const asked = talk.next((event) => event.type === "request")
    await talk.say(question())
    await asked
    await wait(3_000)
    await talk.say(speech(args[0]))
    await talk.next((event) => event.type === "stop")
    await talk.next(spokenDone, 8_000).catch(() => log("the voice said nothing"))
    if (args[1]) {
      // Something more after the stop: does the call carry on?
      await talk.say(speech(args[1]))
      await talk.next(spokenDone, 15_000)
    }
    await talk.end()
  } else if (mode === "long") {
    const talk = call("long", { type: "start", protocol: 1, agent, ...extra })
    await talk.next(isLive)
    for (let i = 0; i < Number(args[0] ?? LONG.length); i++) {
      const line = LONG[(i + Number(args[1] ?? 0)) % LONG.length]
      const from = talk.events.length
      const asked = talk.next((event) => event.type === "request")
      await talk.say(question())
      await asked
      await wait(500)
      // A word first, as agents do, and the answer around when the voice finishes saying it, which can split the answer over two turns.
      talk.send({ type: "agent", event: "note", text: "Sure, one moment." })
      await talk.next((event) => event.type === "voice" && /one moment/i.test(String(event.text)))
      await wait(i * 300)
      talk.send({ type: "agent", event: "reply", text: line })
      // Heard out once the voice has said nothing for a while.
      for (let quiet = Date.now(), seen = talk.events.length; Date.now() - quiet < 6_000; await wait(200)) {
        const now = talk.events.length
        if (talk.events.slice(seen, now).some((event) => event.type === "voice")) quiet = Date.now()
        seen = now
      }
      const heard = words(talk.events.slice(from).filter(spokenDone).map((event) => event.text).join(" "))
      let at = 0
      const missed = words(line).filter((word) => { const found = heard.indexOf(word, at); if (found >= 0 && found < at + 15) { at = found + 1; return false } return true })
      log(`answer ${i + 1}: heard ${words(line).length - missed.length} of ${words(line).length} words${missed.length ? `, missed: ${missed.join(" ")}` : ""}`)
    }
    await talk.end()
  } else if (mode === "two") {
    const [voiceA = "cove", voiceB = "maple"] = args
    const a = call(`A(${voiceA})`, { type: "start", protocol: 1, agent, ...extra, voice: voiceA }, answering)
    const b = call(`B(${voiceB})`, { type: "start", protocol: 1, agent: { ...agent, name: "Bram", about: "Bram is a helper who looks after the user's website." }, ...extra, voice: voiceB }, answering)
    const [liveA, liveB] = await Promise.all([a.next(isLive, 40_000), b.next(isLive, 40_000)])
    log("live voices:", liveA.voice, liveB.voice)
    await Promise.all([a.say(question()), b.say(question())])
    const [lineA, lineB] = await Promise.all([a, b].map((talk) => spoken(talk, (text) => /forty|42/i.test(text))))
    log(`A asked ${voiceA}, got ${liveA.voice}: ${lineA.pitch}: ${lineA.text}`)
    log(`B asked ${voiceB}, got ${liveB.voice}: ${lineB.pitch}: ${lineB.text}`)
    // Nothing is pending now: an agent that finishes earlier work, and one that needs the user.
    a.send({ type: "agent", event: "reply", text: "I also finished moving the old backups into a folder called archive." })
    b.send({ type: "agent", event: "asks", text: "Should I use the blue theme, or stay with the green one?" })
    const [unsolicited, asks] = await Promise.all([
      a.next((event) => spokenDone(event) && /archive|backup/i.test(String(event.text))),
      b.next((event) => spokenDone(event) && /blue|green/i.test(String(event.text))),
    ])
    log("A told the user:", unsolicited.text)
    log("B asked the user:", asks.text)
    await Promise.all([a.end(), b.end()])
  } else {
    console.log("Modes: thread <threadId> | client | stop <stop.wav> [then.wav] | two [voiceA] [voiceB] | long [times] [first]")
  }
} catch (error) {
  log("FAILED", error instanceof Error ? error.message : error)
  process.exitCode = 1
}
process.exit()
