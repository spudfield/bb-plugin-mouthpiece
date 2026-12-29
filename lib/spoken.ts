const FIRST = "The user is talking with you out loud, through Mouthpiece. This message is their speech, transcribed: take spoken forms as they were meant (\"rain dot txt\" is rain.txt). What you write is read aloud to them, and they hear nothing until you write something, so answer in a sentence or two of plain talk before you plan or work. Begin your final message with the answer, in plain sentences: after a long message's opening, the rest is only summed up, and code, file paths and long lists are not read out. Later spoken messages carry a short note that they were spoken."
const LATER = "Spoken through Mouthpiece."

/**
 * What the agent is told with the user's words, which the user doesn't see: all of it with a talk's first message, and
 * that they were spoken with each one after. What they type meanwhile comes without it.
 */
export const spokenNote = (told: boolean) => `<talk>${told ? LATER : FIRST}</talk>`
