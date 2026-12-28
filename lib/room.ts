/**
 * Tells the user from their room, so that a fan or a street isn't taken for talking. Given the microphone's level every
 * 20 ms, it learns how loud the room is, and says how far the sound is above that: 0 for the room alone, 1 for someone talking.
 */
export function aboveRoom() {
  let room = -35 // in decibels
  return (level: number) => {
    if (!level) return 0 // muted
    const now = 20 * Math.log10(level)
    // Down at once, in the gaps between words, and up slowly, so that talking isn't taken for the room.
    room = Math.min(-30, room + (now < room ? (now - room) * 0.2 : Math.min(0.03, now - room)))
    return Math.min(1, Math.max(0, (now - room - 6) / 10))
  }
}
