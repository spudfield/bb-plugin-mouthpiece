// How loud the user has the voice, on this device: 0 to 100, and 50 until they change it.
import { useSyncExternalStore } from "react"

const KEY = "mouthpiece.volume"
export const USUAL = 50

const listeners = new Set<() => void>()
const tell = () => listeners.forEach((listener) => listener())
// Changed in another window.
addEventListener("storage", (event) => { if (event.key === KEY) tell() })

export function volume() {
  const saved = Number(localStorage.getItem(KEY) ?? USUAL)
  return saved >= 0 && saved <= 100 ? saved : USUAL
}

export function setVolume(to: number) {
  localStorage.setItem(KEY, String(to))
  tell()
}

export function onVolume(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const useVolume = () => useSyncExternalStore(onVolume, volume)

/** What sound is multiplied by. Twice the volume sounds about twice as loud, which takes 10 dB. */
export const gain = () => (volume() / USUAL) ** 1.66
