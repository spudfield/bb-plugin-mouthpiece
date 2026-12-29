---
name: extend-mouthpiece
description: Make a talk indicator or a voice provider for Mouthpiece, the BB plugin for talking out loud with agents. Read when the user wants something else to move on screen while they talk (an animation, visualizer or look), or wants the voice to come from another service or model, such as the OpenAI Realtime API or ElevenLabs. ChatGPT and Gemini Live are built in.
---

# Extend Mouthpiece

Mouthpiece is the BB plugin for talking out loud with agents. You can add two things to it, each as a small new plugin that belongs to the user. Mouthpiece finds that plugin by itself.

| To make | Copy this folder | Contract file (read it) | File you write |
|---|---|---|---|
| A talk indicator, "Visual indicator" in the settings: what moves over the message box while the user talks | `indicator/` (a ring that beats) | `indicator.ts` | `app.ts` |
| A voice provider: the service the voices come from | `voice-provider/` (it hums) | `provider.ts` | `server.ts` |

Both folders are in this skill's folder, beside this `SKILL.md`, and work as they are.

Rules:

- Never change Mouthpiece or its installed files. An update would undo the change.
- Never change the contract file (`indicator.ts` or `provider.ts`) in the copy. Its comments say what each part must do.
- Never ask the user for an API key or other secret in the chat.

## Steps

Below, `<folder>` is the full path of your new copy and `<id>` is the new plugin's id.

1. Copy the example folder to `<folder>`, where the user keeps their code. Put it in the current project only if the user asks. If you can't write anywhere else, use the current folder and tell the user where the plugin is. BB runs the plugin from `<folder>`, so it must stay there.
2. Name it:
   - `package.json`: set `name` to `bb-plugin-<id>` (`<id>` in lowercase letters, digits and `-`, and not the id of a plugin in `bb plugin list`). Set `bb.name` and `bb.description`.
   - `icon.svg`: draw a new icon.
   - The code: set `id` to `<id>`, and `name` to what the user will see in the list. For an indicator they are in the `addIndicator` call in `app.ts`. For a voice provider they are in the `VoiceProvider` object in `server.ts`. Also replace the other mentions of "Hum" there.
3. Write the plugin: see "A talk indicator" or "A voice provider" below.
4. In `<folder>`, run `npm install`, then `npm run check`. The check must pass with no errors.
5. Run `bb plugin install <folder> --yes`. Then run `bb plugin list` to see that the plugin is running. If it isn't, `bb plugin logs <id>` says why.
6. After any later edit, run `npm run check` in `<folder>`, then `bb plugin reload <id>`, which rebuilds the plugin and restarts it.
7. Tell the user to pick it in Mouthpiece's settings, under "Visual indicator" or "Provider". To get there: open BB's Settings, then Mouthpiece under Plugins in the sidebar. It appears there at once, or after reloading the page.

## A talk indicator

In `app.ts`, replace the body of `draw`. `draw(element, now)` gets:

- `element`: an empty element. Fill it with a canvas, SVG or plain elements. Set styles on those elements directly, not through a stylesheet.
- `now()`: returns the current moment: how loud each side is (`you`, `voice`), what is going on (`state`), the words being said (`words`), the sound's pitches (`spectrum`) and shape (`wave`), and the theme's `colors`. `indicator.ts` defines each.

`draw` must return a function that stops all drawing and removes everything it added.

Design:

- Show who is talking, and show quiet when nobody is. Mouthpiece's own indicators mostly use the theme's text color for the user, its accent for the agent, and fainter text color for nobody.
- BB has many themes, light and dark. `now().colors` has the current one's `text`, `page`, `accent`, `blue`, `green`, `yellow`, `red` and `purple`. Any other color must show on all themes.
- Mouthpiece already shows the words the voice is saying, in a line over the indicator. Only if the user wants the words drawn differently or not shown: set `drawsWords: true` beside `id` and `name`, then draw `now().words` yourself, or don't.

Sounds: talking starts and stops with two soft notes. Only if the user wants other sounds, set `sounds` beside `id` and `name`. Mouthpiece plays its own note pair for `start` or `stop` if you leave it out. Each is a function that plays into `out` and returns its length in seconds, 3 at most:

```ts
sounds: {
  start(out) {
    const tone = new OscillatorNode(out.context, { frequency: 660 }), gain = new GainNode(out.context, { gain: 0.12 })
    gain.gain.setTargetAtTime(0, out.context.currentTime + 0.05, 0.06)
    tone.connect(gain).connect(out)
    tone.start()
    tone.stop(out.context.currentTime + 0.4)
    return 0.4
  },
},
```

Keep them short and quiet, a peak of about 0.15. For a recording, load it with `fetch` and `decodeAudioData` when the plugin starts, and play it with an `AudioBufferSourceNode`.

To learn from Mouthpiece's own indicators (canvases, shaders, a statue whose mouth moves), read `lib/indicators` in Mouthpiece's folder. `bb plugin list --json` has that folder as `rootDir`, in the entry whose `id` is `mouthpiece`. Only read it.

Mouthpiece's settings draw the picked indicator with pretend sound, so the user can see it without talking.

## A voice provider

In `server.ts`:

1. Keep what the service needs, such as an API key, in the new plugin's own settings, in `bb.settings.define`, in place of the example's `pitch` (also remove the code that reads `pitch`): `apiKey: { type: "string", secret: true, label: "Acme API key" }`. The user enters the value in that plugin's settings.
2. In `status()`, return the voices and the default voice's id. When something is missing, such as the key, throw an `Error` whose message says what the user must do. Mouthpiece shows that message in its settings, and when the user tries to start talking.
3. Replace the code at the comment `// Speech to text goes here.` (in `hear()`). The example reports a fixed sentence. Report what the user really said with `on.heard(line, text, done)` (`this.o.on` in the example's code). That is how their words reach the agent.
4. Replace the code at the comment `// Text to speech goes here.` (in `hum()`, which `hear()` calls for each frame). Speak the text given to `say()`, send its sound with `on.audio()`, and report the line with `on.speaking(text, done)`.

`provider.ts` says what every other method and event must do.

Sound is mono PCM16 both ways, at 48 kHz unless you say otherwise. If the service uses other rates, set `hears` (the rate it takes) and `speaks` (the rate it gives) beside `id` and `name`, such as `hears: 16_000, speaks: 24_000`. Mouthpiece converts. Don't convert yourself.

Mouthpiece decides when each line is said: one at a time, and only while nobody is talking. Don't queue or hold lines yourself. For this to work:

- Call `on.heard(line, "", false)` as soon as the user begins to talk, even before any words are known, and call it with `done` as `true` when they finish, also if there were no words.
- Call `on.speaking("", false)` with the voice's first sound, and call it with `done` as `true` when its sound has ended or was cut off. If you never do, the next line waits for several seconds.

List every voice the service has in `status()`, with its `language`, `accent` and `description`. Mouthpiece adds stars, and a search box and a language filter to long lists. If a language has more than about 30 voices, set `more: true` on all but the best of them: they then show only in a search or after "Show all". Keep a voice's `id` the same from one time to the next, since the user's choice and stars are kept by it. The default voice's id must be the id of a voice in the list.

To let the user hear a voice before picking it, add `sample(voice)`, which returns a few seconds of it as a sound file, such as MP3 or WAV. Use the service's own samples if it has them. If you have to make one, use its cheapest model: the user pays for it. Without `sample`, the voices have no speaker button.

`open()` must return the session at once. Read settings, which are asynchronous, inside the session, before it calls `on.live()`.

The service must accept text to say at any time during a talk: the agent often has something to say that nobody just asked for. Check this before you start. A model that only answers what it hears won't work. Gemini Live 1 can do it, and Gemini Live Duplex 1 can't.

Prefer separate speech-to-text and text-to-speech: such a voice says only what it is given. If you use a model that holds a conversation, you must tell it that the agent answers, not the model. Give each line a label that says what to do with it, such as "(Say this line now)", or the model may answer the line. See the prompts in `lib/providers/codex.ts` and `lib/providers/gemini.ts` in Mouthpiece's folder (`rootDir` of `mouthpiece` in `bb plugin list --json`).

To test, ask the user to pick it under "Provider" in Mouthpiece's settings and talk.
