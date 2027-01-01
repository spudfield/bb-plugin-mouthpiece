const FIRST = "The user is talking with you out loud, through Mouthpiece, and this is their speech, transcribed: take spoken forms as they were meant (\"rain dot txt\" is rain.txt). What you write is read aloud by a voice that speaks as you. They hear nothing until you write something, so always write before you plan or work: the answer in a sentence or two, or a few words on what you are about to do. Keep your final message short and begin it with the answer: only the opening of a long one is read in full, and code, file paths and long lists are not read out."
const LATER = "Spoken through Mouthpiece."

/**
 * What the agent is told with the user's words, which the user doesn't see: all of it with a talk's first message, and
 * that they were spoken with each one after. What they type meanwhile comes without it.
 */
export const spokenNote = (told: boolean) => `<talk>${told ? LATER : FIRST}</talk>`
