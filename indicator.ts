// What moves over the message box or in the sidebar while you talk, and how a plugin adds its own.
// Mouthpiece brings its own, in lib/indicators. A plugin copies this file as it is and
// calls `addIndicator`. See skills/extend-mouthpiece/SKILL.md.
import type { PluginAppBuilder } from "@get-bb/plugin-sdk/app"

/** What there is to show at this moment. */
export interface Moment {
  /** How loud the user is, from 0 to 1, as it sounds to the ear. 0 while they are muted. */
  you: number
  /** How loud the agent's voice is, the same way. */
  voice: number
  state: "connecting" | "listening" | "speaking" | "working" | "muted"
  /** The sentence the agent's voice is saying, as far as it has got, or "". Mouthpiece shows it over the indicator, unless that `drawsWords`. */
  words: string
  /** How strong each pitch in a side's sound is, low to high, in as many bands as asked. Each is 0 to 1. */
  spectrum(of: "you" | "voice", bands: number): number[]
  /** The shape of a side's sound right now, in as many points as asked. Each is -1 to 1. */
  wave(of: "you" | "voice", points: number): number[]
  /** BB's theme, as the user has it now. Each is `rgb(1, 2, 3)`, ready for a canvas too. */
  colors: Colors
}

export interface Colors {
  /** What is behind the indicator, and BB's text on it. */
  page: string
  text: string
  /** The theme's own color. */
  accent: string
  /** The theme's take on these. */
  blue: string
  green: string
  yellow: string
  red: string
  purple: string
}

export interface Indicator {
  /** Never changes: the user's choice is saved under it. Letters, digits, `-` and `_`. */
  id: string
  /** What the user sees in Mouthpiece's settings. */
  name: string
  /** It shows `words` its own way, or not at all, so Mouthpiece doesn't, and leaves no room for them. */
  drawsWords?: boolean
  /** What the user hears as talking starts and stops, in place of Mouthpiece's two notes. Those play for one that is left out. */
  sounds?: { start?: PlaySound; stop?: PlaySound }
  /**
   * Draws in `element` until the function it returns is called. The element is empty and as tall as what is put in it: up
   * to 72 pixels looks right. It is nearly as wide as the message box, or about 240 pixels in the sidebar, where it is
   * drawn while the user looks elsewhere. Its bottom edge lies on the border of the box or the buttons below it, so a
   * drawing can stand on that. Mouthpiece shows mute and stop itself. Ask `now` for the moment on every frame. More than
   * one can be drawn at a time.
   */
  draw(element: HTMLElement, now: () => Moment): () => void
}

/**
 * Plays a short sound into `out`, with Web Audio nodes made from `out.context`, and returns how many seconds it lasts: 3 at
 * most. It starts at once, so a sound from a file has to be loaded before.
 */
export type PlaySound = (out: AudioNode) => number

/** Offers an indicator in Mouthpiece's settings for as long as this plugin is on. Mouthpiece may load before or after it. */
export function addIndicator(app: PluginAppBuilder, indicator: Indicator) {
  app.contentScripts.register({
    id: `indicator-${indicator.id}`,
    mount() {
      registered().add(indicator)
      dispatchEvent(new Event(CHANGED))
      return () => {
        registered().delete(indicator)
        dispatchEvent(new Event(CHANGED))
      }
    },
  })
}

/** Sent to the window when an indicator comes or goes. */
export const CHANGED = "bb-plugin-mouthpiece.indicators"

/** Every indicator now on, by id. Of two with the same one, the latest. */
export const indicators = () => new Map([...registered()].map((indicator) => [indicator.id, indicator]))

/** BB runs its plugins in one page, so they share this. The number changes if this file ever does in a way that breaks an indicator. */
export function registered(): Set<Indicator> {
  const shared = globalThis as { [key: symbol]: Set<Indicator> | undefined }
  return shared[Symbol.for("bb-plugin-mouthpiece.talk-indicators.1")] ??= new Set()
}
