### How it works

The voice ('mouthpiece') is a separate live model that listens to you and speaks for the agent. The agent still does all the thinking and the work, so it works with agents of any provider.

### Providers

- GPT-Live through your ChatGPT plan (using the official Codex app-server, no auth tokens)
- Gemini Live 1 with a Google API key
- Prompt your own provider plugin for anything else. [Contributions welcome](https://github.com/spudfield/bb-plugin-mouthpiece).

### Customizing

- Change voices, visualizer, and how the voice model acts
- Create your own visualizer by prompting for a new small plugin

### Using it

Press the sound wave in the composer, or Ctrl+Shift+S to start a voice session. When you pause, your words go to the thread's agent as an ordinary message. The voice will give quick answers and read the underlying agent's replies. You can interrupt the voice at any point. Say "stop" and the agent stops.
