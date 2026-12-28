// The smallest talk indicator: a plugin that adds a ring to Mouthpiece, which beats
// with whoever is talking. A real one replaces what `draw` does.
import { definePluginApp } from "@get-bb/plugin-sdk/app"
import { addIndicator } from "./indicator" // a copy of Mouthpiece's own

export default definePluginApp((app) => {
  addIndicator(app, {
    id: "pulse",
    name: "Pulse",
    draw(element, now) {
      const ring = element.appendChild(document.createElement("div"))
      ring.style.cssText = "width:28px;height:28px;margin:20px auto;border-radius:50%;border:2px solid"
      let size = 1, frame = 0
      const tick = () => {
        const { you, voice, state, colors } = now(), loud = Math.max(you, voice)
        // Sound jumps about: the ring follows it smoothly.
        size += (1 + loud * 1.2 - size) * 0.2
        ring.style.transform = `scale(${size})`
        ring.style.borderColor = loud < 0.05 ? "var(--muted-foreground)" : you > voice ? colors.text : colors.accent
        ring.style.opacity = state === "muted" ? "0.4" : "1"
        frame = requestAnimationFrame(tick)
      }
      tick()
      return () => { cancelAnimationFrame(frame); ring.remove() }
    },
  })
})
