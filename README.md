# Mouthpiece

Talk out loud with your agents in [BB](https://getbb.app), and hear them answer.

![A thread in BB with Mouthpiece open over the composer](assets/talking.jpg)

When you finish speaking, what you said goes to the thread's agent as an ordinary message. A pause to think doesn't send it early: Mouthpiece waits about two seconds, or four if you stopped mid-sentence. A live voice reads you the agent's replies. It may also say a few words of its own as you finish speaking. You can talk over it, and keep talking while the agent works. It works with agents of any provider.

## Set up

1. Install Mouthpiece from BB's plugin marketplace, or with `bb plugin install npm:bb-plugin-mouthpiece`. It needs BB 0.52 or later.
2. On the computer that runs BB, install the [Codex CLI](https://developers.openai.com/codex/cli) and sign in with ChatGPT:

   ```sh
   codex login
   ```

This uses your ChatGPT plan, not an API key. It relies on an experimental part of Codex that OpenAI could change at any time. Tested on macOS with Codex 0.180.

Or use Google's Gemini Live instead, without Codex: in Mouthpiece's settings, pick **Gemini Live** under **Voice provider** and enter a Gemini API key from [Google AI Studio](https://aistudio.google.com/api-keys). Google may charge your key for the time you talk.

Browsers only allow the microphone over https or on localhost, so if BB runs on a different computer from your browser, open it over https.

## Use

- **Start:** press the sound wave in the composer. In a new thread, the first thing you say starts the thread. On a phone, tap the message box to see the button. Two rising notes mean the voice hears you now.
- **Stop:** press **Stop talking**. Ctrl+Shift+S also starts and stops, and you can change it in BB's Settings under Keyboard. Two falling notes mean it has stopped, whatever stopped it.
- **Mute:** press the microphone beside **Stop talking**.
- **Change the voice or its volume:** right-click the sound wave. While you talk, right-click **Stop talking** instead.
- **Pick a microphone:** right-click BB's own voice input button, beside the sound wave. Mouthpiece uses the one you pick there, from the next time you start talking.
- **See what is heard:** while the message box is empty, it shows your words until they are sent. You can still type and send as usual. In a new thread, sending a typed message starts the thread and stops talking.
- **Interrupt:** just speak, and the voice goes quiet.
- **Stop the agent's work:** say only "stop" or "cancel".
- **Questions and approvals:** the voice reads you the agent's question, or says it needs your approval. Answer in the thread.
- **Look elsewhere:** talking goes on, in one BB window at a time. The bottom of the sidebar shows the thread's title and the talk indicator, and you can mute or stop there. Press the title or the indicator to go back to the thread. If the sidebar is closed, it opens. On a phone, or if you close it again, a small bar at the top of the page shows the title and the buttons instead.

Short answers are read close to word for word. Answers of more than about 60 words are shortened: you hear the opening, then the rest summed up, with any warnings, failures, decisions and questions kept in. The full text is in the thread. To hear everything, say so in [Custom instructions](#settings).

The voice doesn't read out code, file paths, logs or long lists. It says in a few words what they are. It gets only the first 4,000 characters of a final answer.

## Settings

- **Spoken updates:** how many of the agent's progress messages you hear while it works, each summed up in a sentence.
  - **None:** no progress messages.
  - **One per 20 seconds:** a message is spoken only if the voice has been quiet for 20 seconds.
  - **All of them:** every message.

  With any choice, you hear the agent's first message after you speak, its final answer and its questions.
- **Custom instructions:** how the voice talks, such as its tone, its language and how much of an answer it says. For example, "Read long answers in full. Dry and a bit grumpy." This goes to the voice, not the agent. Changes apply the next time you start talking.
- **Stop when idle (minutes):** talking stops after this many minutes with nobody speaking and the agent not working. The default is 5, and 0 means never.
- **Stop when you're away (minutes):** talking stops after this many minutes without a word from you, spoken or typed, even while the agent works. The agent carries on. The default is 30, and 0 means never.
- **Talk indicator:** what moves over the message box while you talk, or in the sidebar while you look elsewhere. Pick one of Mouthpiece's or [make your own](#make-your-own).

The next three are also in the sound wave's right-click menu.

- **Voice provider:** the service the voices come from. ChatGPT through Codex and Gemini Live are built in. Other plugins can add more. If the one you picked is off, Mouthpiece tells you and never uses another in its place. You can also [make one](#make-your-own).
- **Voice:** the voice you hear. Search the list by name, accent or description, or narrow it to a language. Click the star beside a voice to keep it at the top. Gemini Live has over 2,000 voices, so its list starts with the main ones: search, or press **Show all** at the end, for the rest. With ChatGPT, the voice starts as the one set on your ChatGPT account.
- **Volume:** how loud the voice and Mouthpiece's own sounds are, on this device. Mouthpiece plays every voice at the same loudness, so you shouldn't need to change it when you change the voice. The default is 50%.

These two show only while Gemini Live is picked:

- **Gemini API key:** kept in a file on the computer that runs BB, which only your user account can read.
- **Thinking level:** how long Gemini thinks before it speaks. Your agent does the real thinking, so the default, Minimal, is usually enough.

## Privacy

While you talk, the voice provider you picked gets these, whatever model your agent runs on. That is OpenAI, through your ChatGPT account, or Google, through your Gemini API key.

- what your microphone hears, unless you mute it
- the thread's title and its last 8 messages, each cut to 700 characters
- what the agent writes and asks while you talk
- the steps the agent takes, such as the commands it runs
- your custom instructions

None of your audio or thread is sent before you start. Mouthpiece keeps no audio recording, and saves your words only as messages in the thread.

If you pick a voice other than the one on your ChatGPT account, Mouthpiece switches your account to it for a moment each time you start talking, then switches back. If your account is ever left on the other voice, reload Mouthpiece to restore yours.

## When something is wrong

| You see | Do this |
|---|---|
| Codex CLI not found, or Codex isn't signed in with ChatGPT | On the computer that runs BB, install the Codex CLI and run `codex login`. Or pick Gemini Live as the voice provider |
| Google didn't accept your Gemini API key | Remove the key in Mouthpiece's settings and enter one from [Google AI Studio](https://aistudio.google.com/api-keys) |
| Your Gemini API key is at its limit | Wait a while, or check the key's limits in Google AI Studio |
| This version of Codex doesn't work with Mouthpiece | Update Codex with `codex update` and Mouthpiece in BB, then try again |
| Microphone access is blocked | Allow the microphone for BB's address in your browser, or for BB in your system's privacy settings |
| ChatGPT's voice didn't respond, or the connection was lost | Check your internet connection and start again. Mouthpiece already tries twice when starting fails. If it keeps happening, update Codex and Mouthpiece |
| The voice hears itself | Use headphones, or turn the speakers down |

For anything else, check Mouthpiece's log: `bb plugin logs mouthpiece`.

To work on Mouthpiece, see [DEVELOPING.md](DEVELOPING.md).

## Make your own

Ask an agent in BB for a new **talk indicator** or **voice provider**. For example:

> Make a talk indicator for the Mouthpiece plugin that looks like a lava lamp.

> Add a voice provider to the Mouthpiece plugin for the OpenAI Realtime API.

Mouthpiece includes the instructions and examples the agent needs. The agent makes a small plugin of your own, which shows up in Mouthpiece's settings, so you don't need to fork Mouthpiece. To write one yourself, start from [skills/extend-mouthpiece](skills/extend-mouthpiece/SKILL.md).
