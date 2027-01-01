---
name: mouthpiece
description: How Mouthpiece, the plugin for talking out loud with an agent, works, and what to do when it doesn't. Read when the user asks about it. You don't need it to answer someone who is talking with you.
---

# Mouthpiece

Mouthpiece is the BB plugin that lets the user talk out loud with an agent and hear it answer.

While the user talks, their words reach you as ordinary messages, each with a note only you see that says it was spoken. That note says how to answer. The rest of this file is for answering questions about Mouthpiece.

## Using it

- The sound wave button in the composer starts talking. "Stop talking" ends it. Ctrl+Shift+S does both, unless the user changed the shortcut in BB's Settings under Keyboard.
- The microphone button next to "Stop talking" mutes.
- Right-clicking the sound wave button, or pressing Shift+F10 on it, opens a popup to pick the voice provider, the voice and the volume, with a button to all of Mouthpiece's settings. While the user talks, right-clicking "Stop talking" opens the same popup.
- Mouthpiece uses the microphone picked for BB's own voice input: right-click BB's microphone button in the composer. A change applies from the next talk. If that microphone is not connected, the browser uses another.
- The user's words are sent about two seconds after they pause, or four if they stopped mid-sentence. Until then they show in the message box, if it is empty. The user can still type and send as usual.
- Speaking interrupts the voice.
- In a new thread, the first thing the user says starts the thread. Sending a typed message there instead starts the thread and stops talking.
- Talking goes on while the user looks at another page. The bottom of the sidebar then shows the thread's title, which leads back to it, the talk indicator, and buttons to mute and stop. On a phone, or with the sidebar closed, a small bar at the top of the page does.
- The voice answers small things, such as a sum or a thank you, by itself. What the user said then shows at the start of their next message, or as a message of its own when they stop talking. What the voice answered doesn't show in the thread, but you are told of it.
- The voice doesn't read out code, file paths, logs or long lists: it says in a few words what they are. It gets only the first 4,000 characters of your final message.
- Saying just "stop" or "cancel" while you work stops your turn. So do short forms such as "cancel that" or "please stop". Any longer sentence with those words reaches you as an ordinary message.
- A thread has one talk at a time, and so do all BB windows of one browser: starting another ends the first.
- The voice tells the user when you ask a question with a prompt or need an approval. They answer it in the thread. A question you ask in an ordinary message can be answered out loud.

## Settings

To get there: right-click the sound wave button and press "Mouthpiece settings", or open BB's Settings, then Mouthpiece under Plugins in the sidebar. The ones with a key can also be changed with `bb plugin config mouthpiece set <key> <value>`.

| Setting | Key | What it does |
|---|---|---|
| Custom instructions | `instructions` | How the voice talks: tone, language, how much of an answer it says, and whether you give updates while you work. By default the voice shortens answers of more than about 60 words. "Read long answers in full." turns that off. Applies from the next talk. |
| Idle timeout | `idleMinutes` | Talking stops by itself after this many minutes with nobody talking and you not working. Default 5. `0` means never. |
| Timeout when working | `awayMinutes` | Talking stops by itself after this many minutes without the user saying or typing anything to you, even while you work. Your work goes on. Default 30. `0` means never. |
| Visual indicator | | What moves over the message box while the user talks. |
| Provider | | The service the voices come from. If the one the user picked is off, Mouthpiece says so and never uses another in its place. |
| Gemini API key | | Shown only while Gemini Live 1 is picked. The user enters it there. Never ask for it in the chat. |
| Thinking level | | Shown only while Gemini Live 1 is picked. How long Gemini thinks before it speaks: Minimal (the default), Low, Medium or High. |
| Voice | | Which voice speaks. Long lists have a search box and a language filter. The star beside a voice keeps it at the top of the list, and doesn't change which voice speaks. Gemini Live 1's English list shows its 30 main voices: a search looks through all of them, and "Show all" at the end lists them. The speaker button, which appears as the user points at a voice, plays a short sample without picking the voice. ChatGPT's samples are ready-made and free. Gemini Live 1's are made with the user's API key when asked for, at about a tenth of a cent each. |
| Volume | | How loud the voice and Mouthpiece's own sounds are, from 0% to 100%. Default 50%. Applies at once, and only in this browser on this device. Every voice is first brought to the same loudness. |

To make a new talk indicator or voice provider, read the skill `extend-mouthpiece`.

## The built-in voice providers

GPT-Live through Codex (the default):

- It needs the Codex CLI, signed in with ChatGPT (`codex login`). It uses the user's ChatGPT plan, not an API key.
- It relies on an experimental part of Codex, which OpenAI could change at any time.
- ChatGPT picks the voice model. It can't be changed.
- The voice is a setting on the user's ChatGPT account. Mouthpiece switches it briefly as talking starts, then puts the user's own voice back. If the account is left on another voice, reloading Mouthpiece (`bb plugin reload mouthpiece`) restores it.

Gemini Live 1:

- It needs the user's own Gemini API key, from https://aistudio.google.com/api-keys. Google may charge it for the time they talk. It doesn't need Codex.
- It uses the model Gemini Live 1. The model can't be changed.

## Privacy

While the user talks, the voice provider they picked (OpenAI for ChatGPT, Google for Gemini Live) gets:

- the microphone's sound, unless it is muted
- the thread's title and its last 8 messages, each cut to 700 characters
- what you write, and short descriptions of what you are doing, such as the commands you run
- the user's custom instructions

This happens whatever model you run on.

## When it doesn't work

- Mouthpiece shows an error saying what to do. Follow it. Under Provider in Mouthpiece's settings, the reason talking can't start is shown in place of the Voice list.
- The browser allows the microphone only over https, or on the computer BB runs on.
- If the voice hears itself, the user needs headphones or a lower volume.
- `bb plugin logs mouthpiece` shows Mouthpiece's log.
