import type { Aside } from "./call.ts"

const FIRST = "The user is talking with you out loud, through Mouthpiece, and this is their speech, transcribed: take spoken forms as they were meant (\"rain dot txt\" is rain.txt). What you write is read aloud by a voice that speaks as you. They hear nothing until you write something, so always write before you plan or work: the answer in a sentence or two, or a few words on what you are about to do. While you work they hear what you write too. Write when something comes up that they would want to hear, as often or as seldom as suits the moment and what they have asked of you, and otherwise work quietly. Keep your final message short and begin it with the answer: only the opening of a long one is read in full, and code, file paths and long lists are not read out."
const LATER = "Spoken through Mouthpiece."

/**
 * What the agent is told with the user's words, which the user doesn't see: all of it with a talk's first message, and
 * that they were spoken with each one after. Either also says which of those words the voice answered by itself. What they type meanwhile comes without it.
 */
export function spokenNote(told: boolean, aside: Aside[], instructions: string) {
  const wishes = instructions && ` The user wrote this about how you talk: ${JSON.stringify(instructions)}. Follow what it says about when to speak up and how much to say. The voice sees to the rest.`
  const since = aside.map(({ said, reply }) => ` To ${JSON.stringify(said)}, your voice has already said ${JSON.stringify(reply)}: don't say that again.`).join("")
  return `<talk>${told ? LATER : FIRST + wishes}${since}</talk>`
}
