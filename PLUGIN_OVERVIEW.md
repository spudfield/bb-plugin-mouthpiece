Press the sound wave in the composer, or Ctrl+Shift+S, and say what you want done. Each time you pause, your words go to the agent as an ordinary message. A live voice reads you its replies.

## What you get

- A talk button in every thread. In a new thread, the first thing you say starts the thread.
- While you talk: an animation over the message box, the sentence the voice is saying, and buttons to mute and stop. Your words show in the empty message box until they are sent.
- Interrupting. Start speaking and the voice goes quiet. Say only "stop" or "cancel" and the agent stops working.
- Spoken progress updates while the agent works: none, at most one per 20 seconds, or all of them.
- A choice of voices, and of what moves on screen while you talk.
- Room for your own. Ask an agent to make a new look or add another voice service, and it shows up in Mouthpiece's settings.

## Requirements

- BB 0.52 or later.
- One of these for the voice:
  - ChatGPT: the Codex CLI on the computer that runs BB, signed in with ChatGPT. If Mouthpiece asks, run `codex login` there.
  - Gemini Live: a Gemini API key, entered in Mouthpiece's settings.
- A microphone, and an https address if BB runs on a different computer from your browser.

ChatGPT's voice relies on an experimental part of Codex that OpenAI could change at any time. Tested on macOS with Codex 0.180.

Talking counts toward your ChatGPT plan's limits. With Gemini Live, Google may charge your key for the time you talk. Mouthpiece works with agents of any provider, not only Codex.

## Privacy

While you talk, the voice provider you picked gets these, whatever model your agent runs on: what your microphone hears, the thread's title and latest messages, what the agent writes and asks, the steps it takes, and your custom instructions. None of your audio or thread is sent before you start, and muting stops your sound. Mouthpiece keeps no audio recording. The provider is OpenAI, through your ChatGPT account, or Google, through your Gemini API key.

If you pick a voice other than the one on your ChatGPT account, Mouthpiece switches your account to it for a moment as you start talking, then switches back.
