// What Mouthpiece's own indicators are drawn with: a canvas painted anew every frame, or a shader.
import type { Colors, Indicator, Moment } from "../../indicator"

export type Rgb = readonly [number, number, number]

/** One frame. `you` and `voice` follow the sound smoothly, up faster than down. */
export interface Frame extends Omit<Moment, "colors"> {
  g: CanvasRenderingContext2D
  width: number
  height: number
  seconds: number
  /** Seconds since the last frame. */
  passed: number
  /** The louder of the two. */
  level: number
  /** The same, but followed slowly: it swells with a sentence, not with each syllable. */
  swell: number
  /** Whose turn it is: from 0, the user's, to 1, the agent's. It stays with whoever talked last. */
  turn: number
  /** From 0 to 1, as the user starts to talk. It stays up between words. */
  talking: number
  /** From 0 to 1, as the agent starts to speak. It stays up between words. */
  speaking: number
  /** From 0 to 1, as the agent starts to work. */
  working: number
  colors: Record<keyof Colors, Rgb>
}

export const TAU = Math.PI * 2
export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value))
const lerp = (from: number, to: number, along: number) => from + (to - from) * along
/** Always the same number from 0 to 1 for the same `seed`. */
export const chance = (seed: number) => Math.abs(Math.sin(seed * 12.9898 + 4.1414) * 43758.5453) % 1
/** Wanders smoothly between 0 and 1 as `at` goes up. */
export function noise(at: number, seed = 0) {
  const whole = Math.floor(at), part = at - whole, smooth = part * part * (3 - 2 * part)
  return lerp(chance(whole + seed * 57), chance(whole + 1 + seed * 57), smooth)
}
/** A step from `from` towards `to`, as big as the time that passed. */
export const ease = (from: number, to: number, speed: number, passed: number) => from + (to - from) * (1 - Math.exp(-speed * passed))

export const mix = (from: Rgb, to: Rgb, along: number): Rgb => [lerp(from[0], to[0], along), lerp(from[1], to[1], along), lerp(from[2], to[2], along)]
export const ink = ([red, green, blue]: Rgb, strength = 1) => `rgba(${red | 0}, ${green | 0}, ${blue | 0}, ${clamp(strength)})`

/** Fades what is drawn at both ends, over so many pixels. */
export function soften({ g, width, height }: Frame, over: number) {
  const ends = g.createLinearGradient(0, 0, width, 0)
  for (const [at, strength] of [[0, 0], [over / width, 1], [1 - over / width, 1], [1, 0]]) ends.addColorStop(clamp(at), `rgba(0, 0, 0, ${strength})`)
  g.save(); g.globalCompositeOperation = "destination-in"; g.fillStyle = ends; g.fillRect(0, 0, width, height); g.restore()
}

type Paint = (frame: Frame) => void

/** What both kinds share: a canvas `height` pixels tall, and a frame of everything there is to know, over and over. */
function animate(element: HTMLElement, now: () => Moment, height: number, start: (canvas: HTMLCanvasElement, stopped: AbortSignal) => (frame: Omit<Frame, "g">, scale: number) => void) {
  const canvas = element.appendChild(document.createElement("canvas")), stop = new AbortController()
  canvas.style.cssText = `display:block;width:100%;height:${height}px;transition:opacity .3s`
  const paint = start(canvas, stop.signal)
  let you = 0, voice = 0, swell = 0, turn = 0, talking = 0, heard = -Infinity, speaking = 0, working = 0, last = performance.now(), frame = 0
  const tick = () => {
    const at = now(), width = canvas.clientWidth, scale = devicePixelRatio, time = performance.now(), passed = Math.min(0.05, (time - last) / 1000)
    last = time
    you = ease(you, at.you, at.you > you ? 24 : 9, passed)
    voice = ease(voice, at.voice, at.voice > voice ? 24 : 9, passed)
    const level = Math.max(you, voice)
    swell = ease(swell, level, level > swell ? 2.5 : 1.2, passed)
    if (Math.max(at.you, at.voice) > 0.08) turn = ease(turn, at.voice > at.you ? 1 : 0, 6, passed)
    if (at.you > 0.08) heard = time
    talking = ease(talking, time - heard < 900 ? 1 : 0, 5, passed)
    speaking = ease(speaking, at.state === "speaking" ? 1 : 0, 5, passed)
    working = ease(working, at.state === "working" ? 1 : 0, 5, passed)
    canvas.style.opacity = at.state === "muted" ? "0.45" : "1"
    const colors = Object.fromEntries(Object.entries(at.colors).map(([name, color]) => [name, color.match(/\d+/g)!.map(Number)])) as unknown as Frame["colors"]
    if (width) paint({ ...at, width, height, seconds: time / 1000, passed, you, voice, level, swell, turn, talking, speaking, working, colors }, scale)
    frame = requestAnimationFrame(tick)
  }
  tick()
  return () => { cancelAnimationFrame(frame); stop.abort(); canvas.remove() }
}

/** An indicator painted on a canvas. `start` is called once each time it is shown, and keeps what lasts between frames. */
export function painted(id: string, name: string, height: number, start: () => Paint): Indicator {
  return {
    id, name,
    draw: (element, now) => animate(element, now, height, (canvas) => {
      const g = canvas.getContext("2d")!, paint = start()
      return (frame, scale) => {
        canvas.width = Math.round(frame.width * scale)
        canvas.height = Math.round(height * scale)
        g.scale(scale, scale)
        paint({ ...frame, g })
      }
    }),
  }
}

const SHADER = `#version 300 es
precision highp float;
uniform vec2 size; uniform float scale, time, flow, you, voice, level, swell, turn, talking, speaking, working;
uniform sampler2D picture, sheet; uniform vec3 page, text, accent, blue, green, yellow, red, purple;
out vec4 painted;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
`

/** What is on the sheet in this frame. It is painted again only when `is` changes, since that is slow. `uniforms` are values the shader declares. */
interface Sheet { is: string; paint: () => void; uniforms: Record<string, number[]> }

/**
 * An indicator painted by a shader, whose `vec4 paint(vec2 at)` gives the color of a point, in pixels from the bottom left.
 * `picture` is the address of an image it can read as `picture`, which goes from its top left, at 0, to its bottom right, at 1.
 * `sheet` starts a painter of a second one, `sheet`, as big as the indicator, for what a shader can't draw, such as text.
 */
export function shaded(id: string, name: string, height: number, paint: string, { picture, sheet, ...more }: { picture?: string; sheet?: (canvas: HTMLCanvasElement) => (frame: Frame) => Sheet } & Pick<Indicator, "drawsWords"> = {}): Indicator {
  return {
    id, name, ...more,
    draw: (element, now) => animate(element, now, height, (canvas, stopped) => {
      const gl = canvas.getContext("webgl2", { antialias: false })
      if (!gl) throw new Error("This browser has no WebGL 2.")
      const program = gl.createProgram()
      for (const [kind, source] of [
        [gl.VERTEX_SHADER, "#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID % 2, gl_VertexID / 2) * 4. - 1., 0, 1); }"],
        // A little grain, since a soft gradient shows bands without it.
        [gl.FRAGMENT_SHADER, `${SHADER}${paint}\nvoid main() { vec4 c = paint(gl_FragCoord.xy / scale); float a = clamp(c.a, 0., 1.); painted = vec4(c.rgb * a, a); if (a > 0.) painted += (hash(gl_FragCoord.xy + fract(time)) - .5) / 200.; }`],
      ] as const) {
        const shader = gl.createShader(kind)!
        gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader)
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`${id}: ${gl.getAttachedShaders(program)!.map((shader) => gl.getShaderInfoLog(shader)).join("")}${gl.getProgramInfoLog(program)}`)
      gl.useProgram(program)
      const at = (uniform: string) => gl.getUniformLocation(program, uniform)
      let flow = 0, painted = ""
      const page = sheet && document.createElement("canvas").getContext("2d")!, write = sheet?.(canvas)
      if (page) {
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.uniform1i(at("sheet"), 1)
        for (const [what, how] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, what, how)
      }
      if (picture) {
        const image = new Image()
        image.onload = () => {
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
          gl.generateMipmap(gl.TEXTURE_2D)
          for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE)
        }
        image.src = picture
      }
      // A page can hold only a few of these, so it goes at once.
      stopped.addEventListener("abort", () => gl.getExtension("WEBGL_lose_context")?.loseContext())
      return (frame, scale) => {
        canvas.width = Math.round(frame.width * scale)
        canvas.height = Math.round(height * scale)
        gl.viewport(0, 0, canvas.width, canvas.height)
        flow += frame.passed * (0.25 + frame.level * 1.2 + frame.working * 0.5)
        gl.uniform2f(at("size"), frame.width, height)
        for (const [uniform, value] of Object.entries({ scale, flow, time: frame.seconds % 1000, you: frame.you, voice: frame.voice, level: frame.level, swell: frame.swell, turn: frame.turn, talking: frame.talking, speaking: frame.speaking, working: frame.working })) gl.uniform1f(at(uniform), value)
        for (const [color, value] of Object.entries(frame.colors)) gl.uniform3f(at(color), value[0] / 255, value[1] / 255, value[2] / 255)
        if (page && write) {
          const { is, paint, uniforms } = write({ ...frame, g: page }), now = `${canvas.width} ${canvas.height} ${is}`
          for (const [uniform, value] of Object.entries(uniforms)) gl[`uniform${value.length as 2 | 3 | 4}fv`](at(uniform), value)
          if (now !== painted) {
            painted = now
            page.canvas.width = canvas.width; page.canvas.height = canvas.height; page.scale(scale, scale); paint()
            gl.activeTexture(gl.TEXTURE1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page.canvas)
          }
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
    }),
  }
}
