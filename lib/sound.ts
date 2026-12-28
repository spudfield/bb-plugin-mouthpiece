// What an indicator can hear of a sound: its pitches and its shape.

export interface Sound {
  /** How strong each pitch is, low to high, each 0 to 1. */
  spectrum(bands: number): number[]
  /** The sound's shape right now, each point -1 to 1. */
  wave(points: number): number[]
}

export const SILENCE: Sound = {
  spectrum: (bands) => Array(bands).fill(0),
  wave: (points) => Array(points).fill(0),
}

// Where speech is, in Hz.
const LOW = 110, HIGH = 7000

/** `open` is how much of the sound to let through now, 0 to 1. */
export function listen(ear: AnalyserNode, open = () => 1): Sound {
  ear.fftSize = 2048
  ear.smoothingTimeConstant = 0.5
  const pitches = new Float32Array(ear.frequencyBinCount), shape = new Float32Array(ear.fftSize)
  const width = ear.context.sampleRate / ear.fftSize
  return {
    spectrum(bands) {
      ear.getFloatFrequencyData(pitches)
      const edge = (band: number) => LOW * (HIGH / LOW) ** (band / bands) / width
      return Array.from({ length: bands }, (_, band) => {
        let loudest = -Infinity
        for (let at = Math.floor(edge(band)); at <= edge(band + 1); at++) loudest = Math.max(loudest, pitches[at])
        // High pitches are weaker in speech, but matter as much to the ear.
        const decibels = loudest + 5 * Math.log2((edge(band) * width) / LOW)
        return Math.min(1, Math.max(0, (decibels + 75) / 48)) ** 1.7 * open()
      })
    },
    wave(points) {
      ear.getFloatTimeDomainData(shape)
      // From where it crosses zero upward, so a steady sound stands still.
      let from = 0
      while (from < shape.length / 2 && !(shape[from] <= 0 && shape[from + 1] > 0)) from++
      const step = shape.length / 2 / points
      // Speech is far below the loudest there can be.
      return Array.from({ length: points }, (_, point) => Math.tanh(shape[Math.floor(from + point * step)] * 7) * open())
    },
  }
}
