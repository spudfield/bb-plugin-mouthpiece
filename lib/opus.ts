// Opus for one direction of one call, at 48 kHz. opusscript's own wrapper
// addresses the WASM heap wrongly, which corrupts a second codec in the same
// process, so this talks to its compiled libopus directly. That build takes and
// gives PCM one byte per 16-bit slot.
import { createRequire } from "node:module"

interface Native {
  HEAPU8: Uint8Array
  _malloc(bytes: number): number
  _free(pointer: number): void
  OpusScriptHandler: new (rate: number, channels: number, application: number) => {
    _encode(pcm: number, bytes: number, packet: number, frame: number): number
    _decode(packet: number, bytes: number, pcm: number): number
    delete(): void
  }
}

const VOIP = 2048
const MAX_PACKET = 1276 * 3
const MAX_FRAME = 5760 // 120 ms

let native: Native | null = null
function lib(): Native {
  return native ??= createRequire(import.meta.url)("opusscript/build/opusscript_native_wasm.js")() as Native
}

export class Opus {
  private readonly n = lib()
  private readonly channels: number
  private readonly handler: InstanceType<Native["OpusScriptHandler"]>
  private readonly pcm: number
  private readonly packet: number

  constructor(channels: 1 | 2) {
    this.channels = channels
    this.handler = new this.n.OpusScriptHandler(48_000, channels, VOIP)
    this.pcm = this.n._malloc(MAX_FRAME * channels * 4)
    this.packet = this.n._malloc(MAX_PACKET)
  }

  /** One frame of PCM16 (2.5 to 60 ms) to a packet. */
  encode(pcm: Uint8Array): Buffer {
    this.slots(pcm.length).set(pcm)
    const bytes = this.handler._encode(this.pcm, pcm.length, this.packet, pcm.length / 2 / this.channels)
    if (bytes < 0) throw new Error(`Opus could not encode (${bytes})`)
    return Buffer.from(this.n.HEAPU8.subarray(this.packet, this.packet + bytes))
  }

  /** A packet to PCM16, interleaved when stereo. */
  decode(packet: Uint8Array): Buffer {
    if (packet.length > MAX_PACKET) throw new Error("Opus packet too large")
    this.n.HEAPU8.set(packet, this.packet)
    const samples = this.handler._decode(this.packet, packet.length, this.pcm)
    if (samples < 0) throw new Error(`Opus could not decode (${samples})`)
    return Buffer.from(this.slots(samples * this.channels * 2))
  }

  // A fresh view each time: the heap moves when it grows.
  private slots(count: number) {
    return new Uint16Array(this.n.HEAPU8.buffer, this.pcm, count)
  }

  close() {
    this.handler.delete()
    this.n._free(this.pcm)
    this.n._free(this.packet)
  }
}
