// The indicators Mouthpiece brings, in the order its settings list them. The first is the one people start with.
import { CHANGED, indicators } from "@/indicator"
import { busts } from "./busts"
import { cloud, sun } from "./lights"
import { bars, ridges, scope } from "./waves"

// Their ids start with "mouthpiece-", so that another plugin's "sun" doesn't replace this one's.
export const OWN = [sun, cloud, bars, ridges, scope, busts]
  .map((indicator) => ({ ...indicator, id: `mouthpiece-${indicator.id}` }))

// The one the user picked in Mouthpiece's settings. Kept by the server, so it is the same in every window.
export let picked = OWN[0].id

export function pick(id: string) {
  picked = id
  dispatchEvent(new Event(CHANGED))
}

/** The picked indicator, or Mouthpiece's own while the plugin it is from is off. */
export const pickedIndicator = () => indicators().get(picked) ?? OWN[0]
