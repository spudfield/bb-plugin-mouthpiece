# Mouthpiece

Talk out loud with your agents in [BB](https://getbb.app), and hear them answer.

![Asking an agent a question out loud in BB. A voice reads its answer, shown beside a statue and a shoggoth over the message box](assets/talking.webp)

Press the sound wave in the composer, or Ctrl+Shift+S, and say what you want done. When you pause, your words go to the thread's agent as an ordinary message, and a voice reads you its replies. Long ones are shortened, with the full text in the thread. You can talk over the voice, and keep talking while the agent works.

## How it works

The voice is a separate live model that listens to you and speaks for the agent. The agent still does all the thinking and the work, so Mouthpiece works with agents of any provider.

## Set up

Install Mouthpiece from BB's plugin marketplace, or with `bb plugin install npm:bb-plugin-mouthpiece`. It needs BB 0.52 or later, and one of these for the voice:

- **ChatGPT**, on your ChatGPT plan: install the [Codex CLI](https://developers.openai.com/codex/cli) on the computer that runs BB and sign in with `codex login`. This relies on an experimental part of Codex that OpenAI could change at any time.
- **Gemini Live**: pick it in Mouthpiece's settings and enter a [Gemini API key](https://aistudio.google.com/api-keys). Google may charge your key for the time you talk.

If BB runs on a different computer from your browser, open it over https, or the browser won't allow the microphone.

Right-click the sound wave to change the voice or its volume. For help with anything else, ask an agent in BB: Mouthpiece comes with a guide for it to read.

## Privacy

While you talk, OpenAI or Google, whichever voice you picked, gets your microphone's sound, the thread's title and latest messages, what the agent writes and does, and your custom instructions. Mouthpiece keeps no recordings.

## Make your own

Ask an agent for a new animation to talk with, or for another voice service: "Make a talk indicator for the Mouthpiece plugin that looks like a lava lamp." It makes a small plugin of your own, with no need to fork this one.

To work on Mouthpiece itself, see [DEVELOPING.md](DEVELOPING.md).
