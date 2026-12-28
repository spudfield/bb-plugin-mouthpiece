import { ease, shaded } from "./kit"
import { MARBLE } from "./marble"
import { typewriter } from "./typewriter"

/** A marble head and a shoggoth talk, in fine dots of light. The marble is a photograph. The shoggoth is modelled, wears a smile, and has what it says beside it. */
export const busts = shaded("busts", "Busts", 72, `
// How small they are, the middle between them, and how much of the words shows.
uniform vec3 place;
mat2 turned(float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)); }
float join(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
float ball(vec3 p, vec3 r) { float k = length(p / r); return k * (k - 1.) / length(p / (r * r)); }
// The nearer of two, each a distance and what it is made of.
vec2 near(vec2 a, vec2 b) { return a.x < b.x ? a : b; }
// What stays the same for a whole pixel, worked out once: where its arms lean, and the long tentacle behind it, as a row of places
// with how thick it is there. A pixel that is close to neither the body nor the tentacle has nothing to draw.
vec3 rising[5]; vec2 hanging[6]; vec4 tail[12]; bool byBody, byTail;
void pose(vec2 q) {
  byBody = abs(q.x) < 1.5; byTail = false;
  for (int i = 0; i < 5; i++) { float n = float(i), turn = .45 + n * 1.12; rising[i] = vec3(cos(turn), sin(turn) * .6 - .35, .8 + .1 * sin(n * 2.4)); }
  for (int i = 0; i < 6; i++) { float turn = float(i) * 1.047 + .3; hanging[i] = vec2(cos(turn), sin(turn) * .7); }
  if (q.x < 0. || q.y > .3) return;
  vec2 was, now;
  for (int i = 0; i < 12; i++) {
    // It bends through four points: right, up, near, and how thick.
    float c = float(i) / 11., s = 1. - c;
    vec4 at = s * s * s * vec4(.35, -.42, -.2, .25) + 3. * s * s * c * vec4(1.25, -.75, -.1, .22) + 3. * s * c * c * vec4(2.1, -1.35, 0, .13) + c * c * c * vec4(2.3, -.45, 0, .045);
    at.xy += c * c * (.13 + .04 * voice) * vec2(sin(time * .9 - c * 2.), cos(time * .75 - c * 2.));
    // Its tip rolls up further than the bend does.
    float roll = -pow(max(0., c - .5) * 2., 1.6) * (1.9 + .35 * sin(time * .8));
    now = i == 0 ? at.xy : now + turned(roll) * (at.xy - was) * (1. - .25 * c); was = at.xy;
    byTail = byTail || distance(q, now) < at.w + .3;
    tail[i] = vec4(now, at.zw); tail[i].xz = turned(.62) * tail[i].xz;
  }
}
// The shoggoth. What a point is made of comes back in y: how much light it throws back, or 8 for the mask.
vec2 scene(vec3 p, float open, float shut) {
  float stir = time * 1.3, up = voice * .5 + working * .3;
  float body = 9.;
  if (byBody) {
    body = ball(p - vec3(.05, .02, -.12), vec3(.66, .56, .56));
    body = join(body, ball(p - vec3(.3, .32, -.2), vec3(.4, .36, .38)), .25);
    body = join(body, ball(p - vec3(-.3, .26, -.26), vec3(.34, .32, .34)), .25);
    body = join(body, ball(p - vec3(0, -.5, -.15), vec3(.8, .34, .6)), .3);
    body += .022 * sin(p.x * 9. + stir) * sin(p.y * 10.) * sin(p.z * 9. - stir);
    // Arms that rise and curl outward, thin at their tips.
    for (int i = 0; i < 5; i++) {
      float n = float(i), tall = rising[i].z, h = (p.y - .15) / tall, c = clamp(h, 0., 1.);
      vec2 bend = rising[i].xy * (.3 + .95 * c - .5 * c * c * c) + vec2(sin(c * 5.5 + n * 1.9 + stir), cos(c * 4.5 + n + stir)) * .1 * c * (1. + up);
      float arm = length(vec3(p.xz - bend - vec2(0, -.12), max(0., max(h - 1., -h)) * tall)) - mix(.155, .03, c);
      body = join(body, arm * .7, .12);
    }
    // And others that hang down behind the box.
    for (int i = 0; i < 6; i++) {
      float n = float(i), c = clamp((-.25 - p.y) / 1.2, 0., 1.);
      vec2 bend = hanging[i] * (.42 + .75 * c) + vec2(sin(c * 6. - stir + n * 2.), cos(c * 5. + stir + n)) * .09 * c;
      float arm = length(vec3(p.xz - bend - vec2(0, -.12), max(0., p.y + .25))) - mix(.2, .11, c);
      body = join(body, arm * .65, .1);
    }
  }
  if (byTail) {
    float arm = 9.;
    for (int i = 0; i < 11; i++) {
      vec4 a = tail[i], b = tail[i + 1]; vec3 along = b.xyz - a.xyz, from = p - a.xyz; float h = clamp(dot(from, along) / dot(along, along), 0., 1.);
      arm = min(arm, length(from - along * h) - mix(a.w, b.w, h));
    }
    body = join(body, arm * .85, .16);
  }
  vec2 d = vec2(body, .8);
  if (!byBody) return d;
  // Eyes all over.
  vec4 eyes[7] = vec4[7](vec4(.52, .42, .2, .11), vec4(.62, .02, .28, .13), vec4(-.42, .56, .06, .1), vec4(.2, .66, .1, .09), vec4(.74, -.34, .3, .1), vec4(-.62, -.28, .3, .11), vec4(.36, -.5, .5, .09));
  for (int i = 0; i < 7; i++) {
    vec3 e = p - eyes[i].xyz; float n = float(i), lid = step(.93, fract(time * .19 + n * .37));
    vec3 look = normalize(vec3(-.35 + .3 * sin(time * .7 + n), .1 + .2 * sin(time * .9 + n * 2.), 1.));
    d = near(d, vec2(length(e) - eyes[i].w, lid > .5 ? .5 : dot(normalize(e), look) > .86 ? 0. : 1.1));
  }
  // The mask.
  vec3 k = p - vec3(-.14, .1, .62); k.yz = turned(-.06) * k.yz; k.xy = turned(.07 * sin(time * 2.1) * (.4 + voice)) * k.xy;
  vec3 a = vec3(abs(k.x), k.yz);
  // The smile is always there. Talking, only its lower edge drops.
  float q = min(1., k.x * k.x / .073), arc = -.17 + .04 * open + .14 * q, thick = .03 * (1. - .5 * q);
  float grin = max(max(k.y - arc - thick, arc - open * .17 * sqrt(1. - q) - thick - k.y), abs(k.x) - .27);
  float dark = min(grin, length((a.xy - vec2(.15, .15)) / vec2(.048, .095 * (1. - shut * .85))) - 1.);
  float shell = max(ball(k + vec3(0, 0, .1), vec3(.52, .54, .27)), -.02 - k.z);
  d = near(d, vec2(shell * .8, dark < 0. ? 0. : 8.));
  return d;
}
float bayer(vec2 a) { a = floor(a); return fract(a.x * .5 + a.y * a.y * .75); }
// How light the marble is, or under 0 where there is none.
float stone(vec2 uv) {
  if (uv.x < .012 || uv.x > .988 || uv.y < .01) return -1.;
  float light = textureLod(picture, vec2(uv.x, min(uv.y, .99)), max(0., 2. - log2(max(1., floor(scale))))).r;
  return light < .06 ? -1. : max(0., light - .118) / .882;
}
float marble(vec2 at, float open) {
  vec2 uv = vec2(at.x / 70. / .7665 + .5, 1. - at.y / 70.);
  // Its lips part, and the lower one takes the skin under it along, less and less down to the chin.
  float t = (uv.x - .675) / .094, line = mix(.799, .79, clamp(t * .5 + .5, 0., 1.));
  float part = open * .034 * sqrt(max(0., 1. - t * t)), below = uv.y - line + part * .25;
  if (below > 0.) {
    if (below < part) return 0.;
    uv.y -= part * (1. - smoothstep(0., .954 - line, below));
  }
  return stone(uv);
}
vec4 paint(vec2 at) {
  float fine = max(1., floor(scale)); vec2 cell = floor(at * fine); at = (cell + .5) / fine;
  vec4 words = texture(sheet, vec2(at.x, size.y - at.y) / size);
  if (words.a > 0.) return vec4(words.rgb / words.a, words.a * place.z);
  // Where there is little room, they are smaller.
  at /= place.x;
  float dots = bayer(cell * .5) * .25 + bayer(cell);
  float apart = 62., x = at.x - place.y, who = sign(x), shade = 0., smile = 0.;
  float bright = who < 0. ? talking : speaking, open = clamp((who < 0. ? you : voice) * 1.3 - .08, 0., 1.), beat = time + 1.7;
  if (who < 0.) {
    shade = marble(vec2(x + apart, at.y), open);
    if (shade < 0.) return vec4(0);
  } else {
    vec2 q = vec2(x - apart, at.y - 34.) / 27.5; float shut = step(.965, fract(beat * .27));
    pose(q);
    if (!byBody && !byTail) return vec4(0);
    vec3 o = vec3(q, 5.), way = normalize(vec3(-q * .03, -1.));
    mat2 across = turned(.62 + .05 * sin(beat * .7) - .1 * voice), over = turned(.03 * sin(beat * .9) + .075 * you * sin(time * 5.) - .075 * voice * sin(time * 3.1) - .12 * working);
    float t = 3.6; vec2 hit = vec2(9); vec3 p;
    for (int i = 0; i < 60 && hit.x > .003; i++) {
      p = o + way * t; p.xz = across * p.xz; p.yz = over * p.yz;
      hit = scene(p, open, shut);
      t += hit.x * .8; if (t > 6.6) return vec4(0);
    }
    if (hit.x > .003) return vec4(0);
    if (hit.y > 0.) {
      vec2 e = vec2(.008, 0);
      vec3 n = normalize(vec3(scene(p + e.xyy, open, shut).x, scene(p + e.yxy, open, shut).x, scene(p + e.yyx, open, shut).x) - hit.x);
      vec3 lamp = normalize(vec3(-.7, .7, .7)), toward = lamp;
      toward.xz = across * toward.xz; toward.yz = over * toward.yz;
      vec3 face = n; face.yz = face.yz * over; face.xz = face.xz * across;
      float hollow = clamp(scene(p + n * .14, open, shut).x / .14, 0., 1.) * clamp(.35 + scene(p + toward * .22, open, shut).x / .2, 0., 1.);
      shade = (.05 + .9 * min(hit.y, 1.) * max(0., dot(face, lamp))) * mix(.15, 1., hollow) + .3 * pow(1. - max(0., face.z), 3.) * max(0., face.x + .3);
      smile = step(7.5, hit.y);
    }
  }
  // The dots stay as they are when someone talks, and only grow brighter. Between them is a dim tone, which keeps them soft.
  if (smile > .5) return vec4(page.g < .5 ? vec3(1., .82, .24) : vec3(.98, .74, .08), mix(.12 + .5 * step(dots + .02, .12 + .3 * shade), 1., speaking));
  if (page.g > .5) shade = 1. - shade;
  return vec4(text, mix(shade, step(clamp(dots, .03, .97), shade), .5) * mix(.72, 1., bright));
}
`, {
  picture: MARBLE, drawsWords: true,
  sheet: (canvas) => {
    const write = typewriter(), LINE = 15, LINES = 3
    let font = "", shown = 0, last: string[] = []
    return ({ g, width, height, words, passed, colors }) => {
      // They stand in the middle, or further left where the words need the room. The words start where the tentacle
      // ends. In the sidebar there is no room for words.
      const beside = width > 260, small = Math.min(1, width / (beside ? 390 : 232)), across = width / small
      const middle = Math.min(across / 2 - 12, beside ? across - 292 : across), from = Math.round((middle + 140) * small)
      g.font = font ||= `500 11px ${getComputedStyle(canvas).fontFamily}`
      const lines = beside ? write(g, words, passed, width - from - 4) : []
      shown = ease(shown, lines.length ? 1 : 0, 10, passed)
      // As they fade, the last ones stay.
      if (lines.length) last = lines.slice(-LINES)
      return {
        uniforms: { place: [small, middle, shown] },
        is: [colors.page, ...last].join("\n"),
        paint() {
          g.font = font; g.textBaseline = "middle"
          // Yellow, over a small shadow. On a light page it is deeper, to be read.
          const light = colors.page[1] > 128
          last.forEach((line, row) => {
            const at = height - 34 * small + (row - 1) * LINE
            g.fillStyle = light ? "rgb(92, 58, 0)" : "rgb(128, 84, 12)"; g.fillText(line, from + 0.5, at + 0.75)
            g.fillStyle = light ? "rgb(236, 170, 0)" : "rgb(255, 209, 61)"; g.fillText(line, from, at)
          })
        },
      }
    }
  },
})
