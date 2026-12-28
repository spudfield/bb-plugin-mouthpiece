// Indicators of light and liquid, painted by shaders.
import { shaded } from "./kit"

// Its colors from the middle, at 0, outward: by day the agent, by night you.
const SUNLIGHT = `
vec3 sunlight(float t) {
  vec3 day = mix(mix(red, purple, smoothstep(1.2, 2.6, t)), mix(yellow, vec3(1), .35), exp(-t * t * 1.5));
  vec3 night = mix(mix(blue, purple, smoothstep(1., 2.6, t)), max(text, vec3(.85)), exp(-t * t * 1.3));
  return mix(night, day, turn);
}`

/** A sun over the edge of the box, with no edge of its own. It grows with the sound, and stays as bright while someone talks. */
export const sun = shaded("sun", "Sun", 72, `${SUNLIGHT}
vec4 paint(vec2 at) {
  vec2 p = at - vec2(size.x * .5, -5.);
  float around = atan(p.y, p.x), r = 19. + swell * 22. + level * 4. + sin(time * .9) + working * 2. * sin(time * 1.8);
  float d = length(p * vec2(.9, 1.)) + (noise(vec2(around * 1.4, time * .35)) - .5) * 5. * swell;
  float t = d / r;
  float light = exp(-t * t * .8) + .28 * exp(-t * 1.1);
  float a = light * mix(.48, .8, max(talking, speaking)) * smoothstep(size.y, size.y * .5, at.y) * smoothstep(size.x * .5, size.x * .25, abs(p.x));
  return vec4(sunlight(t), a);
}`)

/** A dim, grainy glow behind the box, whose soft lights slowly rise, wander and melt into each other. Each takes to the sound in its own way. */
export const cloud = shaded("cloud", "Cloud", 96, `${SUNLIGHT}
vec4 paint(vec2 at) {
  float x = at.x - size.x * .5, wide = min(size.x * .5, 340.), light = 0., hue = 0.;
  for (int i = 0; i < 5; i++) {
    float n = float(i), t = flow * .16 + n * 17.;
    float lift = swell * (.3 + 1.2 * noise(vec2(t * 1.8, n + 3.))), rise = .5 + .5 * sin(t * (1.5 + .3 * n));
    // The ones at the ends stay lower.
    float off = (n + .5) / 5. - .5 + .34 * (noise(vec2(t, n)) - .5);
    vec2 home = vec2(off * 1.3 * wide, -14. + rise * (28. + 22. * lift) * (1. - 1.3 * abs(off)));
    vec2 d = (vec2(x, at.y) - home) / (vec2(14. + wide * (.11 + .09 * hash(vec2(n, 5.))), 32. + 9. * hash(vec2(n, 8.))) * (.85 + .3 * lift));
    // Its middle is round and its edge fades for a long way.
    float near = exp(1.7 - 1.7 * sqrt(1. + 1.9 * dot(d, d))) * (.4 + .5 * noise(vec2(t * 1.4, n + 21.)) + .4 * lift);
    light += near; hue += near * hash(vec2(n, 13.));
  }
  hue /= max(light, .001);
  light = 1. - exp(-light * 1.25);
  float speck = hash(floor(at * 1.5) + 3.);
  float a = light * (.94 + .12 * speck) + .2 * light * smoothstep(.975, 1., speck);
  a *= mix(.46, .72, max(talking, speaking)) * smoothstep(size.y, size.y * .35, at.y) * smoothstep(size.x * .5, size.x * .08, abs(x));
  return vec4(sunlight(1.35 - .75 * light + .7 * (hue - .5)), a);
}`)
