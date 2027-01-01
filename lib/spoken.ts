const FIRST = "The user is talking with you out loud, through Mouthpiece. This message is their speech, transcribed: take spoken forms as they were meant (\"rain dot txt\" is rain.txt). What you write is read aloud to them by a voice that speaks as you. The moment they finish, it reacts by itself in a few words, and to them that was you. So go on from there, as if you had just said it, and skip any thanks, hello, okay, \"oh no\" or \"ooh\" of your own. To \"morning, how's it going\" your voice says \"Morning!\" and you write \"The build is green, two tests to go.\", not \"Morning! Going well.\" To \"no, the other file\" it says \"Ah, okay.\" and you write \"Moving it to the config file.\", not \"Got it, the other file.\" The voice only reacts: it answers nothing, and they hear no more until you write something, so answer in a sentence or two of plain talk before you plan or work. Begin your final message with the answer, in plain sentences: after a long message's opening, the rest is only summed up, and code, file paths and long lists are not read out. Later spoken messages carry a short note that they were spoken."
const LATER = "Spoken through Mouthpiece. Your voice has already said the thanks, hello, okay, \"oh no\" or \"ooh\": go on from there."

/**
 * What the agent is told with the user's words, which the user doesn't see: all of it with a talk's first message, and
 * that they were spoken with each one after. What they type meanwhile comes without it.
 * It can't quote what the voice says of its own to them: that is only just beginning as the agent is given the words.
 */
export const spokenNote = (told: boolean) => `<talk>${told ? LATER : FIRST}</talk>`
