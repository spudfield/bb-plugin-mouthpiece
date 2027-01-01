# Developing Mouthpiece

Work from a clone of the repository. The npm package leaves out `probe/`. Run these in the repository's root:

```sh
npm install
bb plugin install .           # once: BB runs the plugin from this folder. Remove an installed Mouthpiece first, which also deletes its settings
bb plugin reload mouthpiece   # after any edit: rebuilds and restarts it
npm run check                 # type check, and compare the example copies (see below)
```

## How it works

The code and the protocol call a talk a call. It has three parts:

- **Client**: has the microphone and speaker.
- **Agent**: gets what the user says, and writes the replies.
- **Voice**: speaks the agent's replies.

| File | What is in it |
|---|---|
| `PROTOCOL.md` | The protocol a client uses to connect an agent and the voice. BB's composer is one client. |
| `app.tsx`, `lib/session.ts`, `lib/audio.ts` | BB's composer as a client. |
| `server.ts` | The endpoints clients connect to, Mouthpiece's settings, and the thread events a talk follows. |
| `lib/call.ts` | One talk. Gives the agent what the user says, and the voice what the agent says. |
| `lib/lines.ts` | Gives the voice the agent's lines one at a time, when nobody is talking, and once more if it never began on one. |
| `lib/rates.ts`, `lib/level.ts` | Bring every provider's sound to 48 kHz and to the same loudness. |
| `lib/room.ts` | Tells the user from the noise in their room. |
| `lib/thread-agent.ts` | A BB thread as a talk's agent. A client reaches any other kind of agent itself. |
| `provider.ts` | What a voice provider is, and how a plugin adds one. |
| `indicator.ts` | What an indicator (the thing that moves over the message box) is, and how a plugin adds one. Mouthpiece's own are in `lib/indicators/`. |
| `lib/providers/codex.ts` | ChatGPT's live voice, over WebRTC. |
| `lib/codex.ts` | Runs `codex app-server`, which sets up that voice. |
| `lib/voices.ts` | Switches the ChatGPT account's voice around each start. |
| `lib/providers/gemini.ts` | Gemini Live 1, over a WebSocket, with its key and thinking level. |
| `lib/gemini-voices.ts` | Lists Gemini's voices. |

### ChatGPT's voice

- `codex app-server` starts when first needed and stops after ten minutes without use.
- Each talk's voice session has a Codex thread behind it. That thread must do no work, so Mouthpiece interrupts its turns.
- The live model answers small things, such as a sum or a thank you, by itself and hands off the rest to the agent. The agent gets them at the start of the user's next message, or as the talk ends, with a note of what the voice answered. A mere "mm-hmm" is no answer: the user's words go on to the agent.
- The model is told that it and the agent are one. When it was told to speak for someone else, it reacted in its own words and then said the agent's line in full, so much was said twice.
- Now and then it answers something and hands it off too, so the user hears two answers.

### Gemini's voice

- It is Gemini Live 1, not Gemini Live Duplex 1: that one takes no text during a talk, so it can't be given the agent's lines.
- Each line needs its label, such as "(Say this line now)". Without one, Gemini answers the line instead of saying it.
- It hands off what the user says by calling a function, and the agent's first line is the function's result. While a call waits for its result, Gemini makes no other.
- Its settings are in Mouthpiece's own section, not in `bb.settings`: BB would show them whichever provider is picked.

## Try it with recorded speech

`probe/bb-call.ts` talks through the installed plugin, using a recording as the microphone. Run `node probe/bb-call.ts` to list what it can do. To use it:

1. Set `MOUTHPIECE` to the `/call` endpoint of the BB to use, such as `ws://127.0.0.1:38886/api/v1/plugins/mouthpiece/http/call`.
2. Make the question, a 48 kHz mono PCM16 recording, at `probe/q.wav`. On macOS:

```sh
say -o probe/q.aiff "How many files are in this folder?"
afconvert -f WAVE -d LEI16@48000 -c 1 probe/q.aiff probe/q.wav
```

## Add an indicator or a voice provider

Each is a separate plugin. Mouthpiece needs no changes, and Mouthpiece and the new plugin can load in either order.

`skills/extend-mouthpiece/` has the guide and a complete example of each. It is a skill, so any BB agent can find it, examples included, when the user asks for an indicator or a voice provider.

`provider.ts` and `indicator.ts` are the contract between Mouthpiece and those plugins:

- The examples hold copies of both files. `npm run check` fails if a copy differs.
- A change that breaks published plugins must also change the number in the shared name: `bb-plugin-mouthpiece.voice-providers.1` or `bb-plugin-mouthpiece.talk-indicators.1`.

## Publish

Mouthpiece is published to npm as `bb-plugin-mouthpiece`. BB's marketplace picks it up from npm within about 30 minutes, without review.

Versions:

- Fixes and additions are 0.1.x.
- A release that breaks `PROTOCOL.md` for its clients must be 0.2.0, with a new protocol number.
- Copies of Too Many Agents take new versions within `^0.1.1` by themselves. Once 0.2.0 is out, a fix for them is a 0.1.x published with `npm publish --tag v0.1`, so that `latest` stays on 0.2.
- A release that needs a newer BB must raise `engines.bb` and `engines.bbPluginSdk` in `package.json`. Older BBs then stay on the last version that works for them.

The repository must stay public, because npm and the marketplace take the author, pictures and links from it.

To release:

1. Set the version: `npm version patch --no-git-tag-version`, or `npm version minor --no-git-tag-version` if the release breaks the protocol. Skip this step for the first release, which is already 0.1.0.
2. Run `bb plugin publish --check --source npm`. It reports what would keep the plugin out of the marketplace. It publishes nothing, and doesn't notice an old build.
3. Commit and push.
4. Run `npm publish`, signed in to npm (`npm whoami` shows who). It runs `npm run check` and `bb plugin build` first, so what ships matches the sources, and collects the licences of what is bundled into `dist/`. `npm publish --dry-run` does the same without publishing.
5. Half an hour later, look for `npm:bb-plugin-mouthpiece` in https://getbb.app/marketplace/index/v1/report.json.
