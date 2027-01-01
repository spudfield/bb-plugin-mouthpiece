# The call protocol, version 1

With this protocol, any client that can capture a microphone and play audio can make voice calls through Mouthpiece. BB's composer is one such client.

- **Client**: the program that connects. It has the microphone and the speaker.
- **Agent**: what the user is talking with.
- **Voice**: speaks for the agent. It comes from a voice provider.

The address is BB's own, such as `127.0.0.1:38886`. BB decides who may connect: a web page from another address is refused with a 403, and a client on another computer has to be signed in to BB.

Everything that may change stays on Mouthpiece's side, such as the voice model, its provider, prompts and how work reaches the agent.

Both sides ignore message types and fields they don't know. New features add messages. They never change what an existing message means.

## Status

`GET /api/v1/plugins/mouthpiece/http/status?locale=en-US`

`locale` is the user's, and optional: a provider can take its default voice from it.

```json
{
  "protocol": 1,
  "talking": 0,
  "available": true,
  "problem": null,
  "provider": { "id": "codex", "name": "GPT-Live through Codex", "pluginId": "mouthpiece" },
  "providers": [{ "id": "codex", "name": "GPT-Live through Codex", "pluginId": "mouthpiece" }],
  "voices": [{ "id": "cove", "name": "Cove", "description": "Composed and direct", "accent": "English (United States)", "language": "en", "starred": false }],
  "voice": "maple"
}
```

| Field | Meaning |
|---|---|
| `protocol` | The protocol version, 1. |
| `talking` | How many calls are open now. Updating or reloading Mouthpiece ends them. |
| `available` | False when a call could not start now, as when the provider the user chose is off. `voices` is then empty and `voice` null. |
| `problem` | When `available` is false, why, as a sentence the user can act on ("Codex isn't signed in with ChatGPT. Run codex login on the computer that runs BB, or pick another voice provider in Mouthpiece's settings."). Otherwise null. |
| `provider` | The voice provider in use, chosen by the user in Mouthpiece's settings: an `id`, a `name` for display, and `pluginId`, the BB plugin it comes from. `pluginId` is missing when that plugin is off. |
| `providers` | All the providers to choose from. |
| `voices` | The voices a call may ask for. |
| `voice` | The voice a call gets when it asks for none: the user's choice in Mouthpiece's settings, or else the provider's default. |

- Voices belong to a provider, so a voice id a client saved under one provider may not exist under another. A call that asks for a voice the provider doesn't have gets the same voice as a call that asks for none.
- `starred` is true for the voices the user starred in Mouthpiece. A client that gives out voices by itself should use only those, if there are any.
- `more` is true for voices that are too many to show at first. A client should leave them out of its lists, unless they are starred or chosen.
- `voices` may be empty and `voice` null when the provider has no choice of voice, or can't list its voices.
- A voice's `description` and `accent` are the provider's own words, only for display. Either may be null.
- A voice's `language` is the ISO 639 code, such as `en` or `fil`, of the language it is made for. It is null when the voice isn't made for one language or Mouthpiece can't tell, as for a novelty voice. A client offering voices unasked should prefer the user's language.
- Asking for the status may start the voice provider, which can take a few seconds.

## A call

One WebSocket per call: `/api/v1/plugins/mouthpiece/http/call`. Text messages are JSON and binary messages are audio.

Several calls may be open at once, but a thread has only one. Starting a second call with a thread ends the first one with an `error`. Archiving or deleting the thread also ends its call with an `error`.

### Audio

Both directions use PCM, signed 16-bit little-endian, mono, 48 kHz.

- The client sends microphone audio as it captures it, in messages of any length that hold whole samples. While its microphone is closed it may send silence or nothing, and Mouthpiece fills the gap. Audio more than 200 ms behind is dropped. Audio sent before the `live` phase may be lost.
- Every voice comes at about the same loudness, whichever provider it is from.
- Mouthpiece sends the voice as it arrives from the provider, in short messages (about 20 ms each from ChatGPT). The client keeps a small buffer and plays it.
- The client cancels echo: what it sends should not contain what it plays.

### Client to Mouthpiece

The first message must be `start`, sent within 15 seconds of the socket opening. `protocol` is the version the client was made for. Mouthpiece refuses a version it doesn't speak.

```json
{ "type": "start", "protocol": 1, "agent": { ... }, "voice": "cove", "locale": "en-US" }
```

- `voice`: an id from `/status`. Optional. It holds for the whole call. To change it, end the call and start another.
- `locale`: the user's. Optional. It decides the voice when `voice` is left out and the user picked none, with providers that go by it.
- `agent`: who the voice speaks for. It is one of:
  - `{ "kind": "thread", "threadId": "thr_…" }`: a BB thread. Mouthpiece sends it requests and watches it.
  - `{ "kind": "new-thread", "spawn": { "projectId": "…", … } }`: a new thread, which the first request starts with these picks. `projectId` is required. `environment`, `providerId`, `model`, `reasoningLevel`, `serviceTier` and `permissionMode` are optional, and mean what they do in BB's `threads.spawn`.
  - `{ "kind": "client", "name": "Aria", "about": "…", "history": [{ "role": "user", "text": "…" }, { "role": "agent", "text": "…" }], "working": false }`: an agent the client reaches itself. Mouthpiece sends the client `request` and `stop`, and the client reports back with `agent`.

In a `client` agent, `name`, `about`, `history` and `working` are optional:

| Field | Meaning |
|---|---|
| `name` | The agent's name. |
| `about` | A sentence or two on who the agent is and where the user meets it, written as if said to the agent ("You look after Sam's home server, and Sam is talking with you from the kitchen."). The voice is given it. The agent is not. |
| `history` | The end of the agent's conversation with the user, oldest first. The voice gets the last 8 messages. |
| `working` | True if the agent is in the middle of a turn as the call starts. |

`history` and `working` are what the voice knows about the conversation as the call starts.

The voice speaks for the agent. What the user says goes to the agent. What the agent says is spoken in the first person, except as the table below says. Of its own, the voice is meant to say only a few words as the user finishes, so they know they were heard.

```json
{ "type": "agent", "event": "reply", "text": "…" }
```

Only with a `client` agent. `event` and `text` say what the agent did:

| `event` | Meaning | `text` |
|---|---|---|
| `step` | It started doing something, including work the user didn't ask for out loud | What it is doing, such as "Running command: npm test", or empty if all that is known is that it is working. Not spoken |
| `note` | It wrote a message while working | The message. Spoken as written, or shorter if it is long, when the user is waiting for an answer. Otherwise it is summed up aloud in a sentence. If several are waiting, only the newest is said |
| `reply` | Its turn ended | Its final message, or empty if it wrote none. One of more than about 60 words is said shorter |
| `asks` | It needs the user: a question or an approval | What it asks |
| `failed` | Its turn failed, or a `request` could not reach it | Why |
| `stopped` | Its turn was stopped | |

The client may send these whether or not a `request` is waiting. So an agent that finishes earlier work during a call can tell the user. What the voice hasn't begun to say when the user's next words go to the agent is dropped, except an `asks`.

A client agent must report when it starts and ends work, because that decides when a quiet call ends (see `reason` below). Every turn ends with a `reply`, `failed` or `stopped`.

```json
{ "type": "spawn", "spawn": { "projectId": "…", … } }
```

Only with a `new-thread` agent. The picks have changed: the thread starts with these. Ignored once the first request has started it.

```json
{ "type": "end", "drop": false }
```

Ends the call. Closing the socket does the same.

If the call ends before the agent has been given everything heard from the user, Mouthpiece gives it the rest. A `client` agent gets it as a last `request` (or `stop`) just before `ended`, so the client must send `end` and keep the socket open until `ended` arrives to receive it. With `drop: true`, which is optional, the rest is dropped.

Mouthpiece ignores a second `start`.

### Mouthpiece to client

```json
{ "type": "phase", "phase": "connecting" }
{ "type": "phase", "phase": "live", "voice": "cove" }
{ "type": "phase", "phase": "ended", "error": "Codex isn't signed in with ChatGPT. Run codex login on the computer that runs BB, or pick another voice provider in Mouthpiece's settings." }
{ "type": "phase", "phase": "ended", "reason": "quiet" }
```

| `phase` | Meaning |
|---|---|
| `connecting` | The `start` was accepted. |
| `live` | The voice hears the client. `voice` is the id it speaks with, or null if unknown. |
| `ended` | The call is over. The socket closes after it. |

`ended` is the last message, with one exception: while the user's last words are still being delivered to a `thread` or `new-thread` agent, `thread` or `agent` messages may follow it.

A `start` that Mouthpiece refuses gets `ended` with an `error`, and no `connecting`.

`connecting` can last a few seconds longer:

- when other calls are starting, since some providers start one call at a time
- when a start failed, since Mouthpiece tries once more when that may help

If the voice isn't live after 30 seconds, the call ends with an `error`.

`ended` may carry:

- `error`, when something went wrong: what happened, and what the user can do about it.
- `reason: "quiet"`, when it was quiet for as long as the user allows, so Mouthpiece ended the call. Nothing is wrong. There are two limits, each a setting:
  - Nobody talked and the agent wasn't working (5 minutes by default). Time the agent waits for the user after `asks` counts as not working.
  - The user said nothing, even if the agent was working (30 minutes by default). What they type counts too, but only with a `thread` or `new-thread` agent: Mouthpiece doesn't see what they type to a `client` agent.

A socket that closes with no `ended` is a call that ended, as when Mouthpiece is reloaded or turned off. A provider may limit how long a call lasts, and the call then ends with an `error`.

```json
{ "type": "heard", "text": "count the text files" }
```

What the user has said that the agent has not been given yet, as it is transcribed, for the client to show filling in. Each message replaces the one before. It empties as the agent is given the words, about two seconds after the user finished, or four when they stopped in the middle of a sentence.

```json
{ "type": "voice", "text": "Sure, counting them now.", "done": false }
```

The line the voice is speaking, sent as it speaks. Each `text` is the whole line so far. `done` once the line finished or was cut off.

```json
{ "type": "flush" }
```

The user started talking, or the voice cut itself off. The client must drop any of the voice's audio not yet played.

```json
{ "type": "request", "text": "count the text files", "note": "<talk>…</talk>", "steer": false }
{ "type": "stop" }
```

Only with a `client` agent. The client answers both with `agent` messages.

- `request`: the client gives the agent `text`, what the user just said, as their message, or as their answer to a question the agent is waiting on. `steer` is true when the agent is in the middle of a turn. What the user says comes as `request`s, one to three seconds after they finish. When the voice answers something by itself, such as a thank you, `heard` goes empty, and the words come on a line of their own at the start of the next `request`, or as a last one when the call ends. After `asks`, all the user says comes, whatever the voice made of it, without any such words from before, so that `text` is only the answer. One sentence comes as several only if they pause in it for four seconds or so.
- `note`, with a `request`: tells the agent that the words were spoken and how to answer. The client gives it to the agent as it is, along with `text`, and doesn't show it to the user. The first one of a call says it all and later ones only that the words were spoken. Any of them can add what the voice already answered by itself. So when `text` didn't reach the agent, or answered a question, the client keeps its `note` and gives that with the next message instead of the next one's own. Since Mouthpiece 0.1.1.
- `stop`: the client stops the agent's turn. It is sent when the user says just "stop" or "cancel" (or a short form such as "cancel that") while the agent is working. Those words don't also come as a `request`.

```json
{ "type": "agent", "status": "working", "request": "…", "step": "…" }
{ "type": "thread", "threadId": "thr_…" }
```

Only with a `thread` or `new-thread` agent, for the client to show:

- `agent`: what the agent is doing (`working`, `done` or `failed`). `request` and `step` are each present only when there is one to show.
- `thread`: the thread a `new-thread` call started.
