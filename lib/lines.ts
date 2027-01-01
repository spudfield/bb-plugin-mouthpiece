// What the agent says, on its way to the voice. A voice model passes over a line that comes while the
// user talks, or right behind another. So it gets one at a time, when nobody is talking, and gets it
// again if it never began on it.
import type { VoiceSession } from "../provider.ts"

// A voice that hasn't begun on a line by then never will, unless its provider says sooner.
const BEGIN_MS = 5_000
// What the voice begins sooner than this after a line is still its reaction to the user.
const TAKEN_IN_MS = 400
// Once the user is done, the voice has this long to begin a reaction before it gets a line.
const REACT_MS = 400
// A voice that has made no sound for this long is done, whether it said so or not.
const STUCK_MS = 8_000
// How the work is going waits this long: an agent's last words can come as that, and right after as its reply.
const BRIEF_MS = 300
// How much of what the agent did lately the voice is told with a line.
const BACKGROUND = 5

/** asks: the question in it for the user, or "". at: when the agent wrote it. */
type Line = { how: "say" | "shorten" | "brief"; text: string; asks: string; again: boolean; at: number }

export class Lines {
  private readonly session: () => VoiceSession | null
  private waiting: Line[] = []
  /** The line the voice was given and hasn't surely begun on, and when. */
  private given: { line: Line; at: number } | null = null
  private background: string[] = []
  private speaking = false
  private soundAt = 0
  private freeAt = 0
  /** The agent's turn is over, which the voice is told after the last line. */
  private over = false

  constructor(session: () => VoiceSession | null) {
    this.session = session
  }

  add(how: Line["how"], text: string, asks = false) {
    // How the work was going before this is old news.
    for (const line of this.waiting) if (line.how === "brief" && line.text !== text) this.know(line.text)
    this.waiting = this.waiting.filter((line) => line.how !== "brief")
    this.waiting.push({ how, text, asks: asks ? text : "", again: false, at: Date.now() })
  }

  /** The agent has the user's next words: what it said before them is old news. Its questions still wait for them. */
  moveOn() {
    this.waiting = this.waiting.filter((line) => line.asks).map((line) => ({ ...line, how: "say", text: line.asks }))
  }

  /** Something the voice should know when it says the next line. */
  know(text: string) {
    this.background = [...this.background, text].slice(-BACKGROUND)
  }

  /** The agent's turn is over, or it began another. */
  settle(silent: boolean) {
    if (this.waiting.length) this.over = true
    else this.session()?.settle(silent)
  }

  unsettle() {
    this.over = false
  }

  /** The user wants to hear no more of it. */
  clear() {
    this.waiting = []
    this.given = null
  }

  /** The voice began to speak, or finished. */
  spoke(done: boolean) {
    this.soundAt = Date.now()
    if (done === !this.speaking) return
    this.speaking = !done
    if (done || (this.given && Date.now() - this.given.at >= TAKEN_IN_MS)) this.given = null
  }

  sound() {
    this.soundAt = Date.now()
  }

  /** The user began to talk: a line the voice hadn't begun on is lost to it. */
  userBegan() {
    this.takeBack()
  }

  userDone() {
    this.freeAt = Date.now() + REACT_MS
  }

  /** Gives the voice the next line, if this is the moment. */
  next(userTalking: boolean) {
    const now = Date.now()
    if (this.speaking && now - this.soundAt > STUCK_MS) this.spoke(true)
    if (userTalking || this.speaking || now < this.freeAt) return
    if (this.given) {
      if (now - this.given.at < (this.session()?.beginsWithin ?? BEGIN_MS)) return
      this.passedOver()
    }
    const session = this.session(), line = this.waiting[0]
    if (!session || !line || (line.how === "brief" && now - line.at < BRIEF_MS)) return
    this.waiting.shift()
    for (const text of this.background.splice(0)) session.know(text)
    session[line.how](line.text)
    this.given = { line, at: now }
    if (this.over && !this.waiting.length) {
      this.over = false
      session.settle(false)
    }
  }

  /** The voice never began on its line. With another waiting, both are given as one, which costs no time. */
  private passedOver() {
    const line = this.given?.line, next = this.waiting[0]
    if (!line || line.again || line.how === "brief" || !next || next.how === "brief") return this.takeBack()
    this.waiting[0] = {
      how: line.how === "shorten" ? "shorten" : next.how, text: `${line.text} ${next.text}`,
      asks: `${line.asks} ${next.asks}`.trim(), again: false, at: next.at,
    }
    this.given = null
  }

  /** The line is given once more, and only once. Not how the work is going: by then it is old, or the user wants no updates. */
  private takeBack() {
    if (this.given && !this.given.line.again && this.given.line.how !== "brief") this.waiting.unshift({ ...this.given.line, again: true })
    this.given = null
  }
}
