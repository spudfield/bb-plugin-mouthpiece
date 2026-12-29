// The voices Gemini offers for a key.
import type { Voice } from "../provider.ts"

export const GEMINI_API = "generativelanguage.googleapis.com/v1beta"
export const KEY_REFUSED = "Google didn't accept your Gemini API key. Check it in Mouthpiece's settings."

/** Mouthpiece asks for its status often, and the list is long. */
let kept: { key: string; at: number; voices: Voice[] } | null = null
const KEEP_MS = 60 * 60_000

type Listed = { id: string; display_name?: string; description?: string; accent?: string; language_code?: string }

/** Gemini's own voices, in every language. Rejects when the key can't be used. */
export async function geminiVoices(key: string): Promise<Voice[]> {
  if (kept?.key === key && Date.now() - kept.at < KEEP_MS) return kept.voices
  const listed: Listed[] = []
  for (let page = ""; ;) {
    const query = new URLSearchParams({ type: "prebuilt", page_size: "1000", ...(page && { page_token: page }) })
    const response = await fetch(`https://${GEMINI_API}/voices?${query}`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(8_000) })
      .catch(() => { throw new Error("Couldn't reach Google. Check your internet connection, then try again.") })
    const body = await response.json().catch(() => ({})) as { voices?: Listed[]; next_page_token?: string; error?: { message?: string } }
    if (!response.ok) throw new Error(response.status === 400 || response.status === 401 || response.status === 403 ? KEY_REFUSED : `Google couldn't list Gemini's voices: ${body.error?.message ?? response.status}`)
    listed.push(...body.voices ?? [])
    page = body.next_page_token ?? ""
    if (!page) break
  }
  const voices = listed.map(({ id, display_name, description, accent, language_code }) => ({
    // Its 30 main voices, such as Puck, are listed as English and have no language in their id. The rest are mostly numbered: "Tutor 7".
    more: !!language_code?.startsWith("en") && id.includes("-"),
    id, name: display_name ?? id, description: description ?? null, accent: accent ?? null, language: language_code?.split("-")[0] ?? null,
  }))
  kept = { key, at: Date.now(), voices }
  return voices
}

/** Google has no samples of its voices, so its cheapest text-to-speech model, which has the same ones, says a line. It costs about a tenth of a cent. */
export async function geminiSample(key: string, voice: string) {
  const response = await fetch(`https://${GEMINI_API}/interactions`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      model: "gemini-3.8-flash-lite-tts",
      input: [{ type: "user_input", content: [{ type: "text", text: "Hi there. What are we working on today?" }] }],
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice }] },
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => { throw new Error("Couldn't reach Google. Check your internet connection, then try again.") })
  const body = await response.json().catch(() => ({})) as { steps?: { content?: { type: string; data?: string }[] }[]; error?: { message?: string } }
  const sound = body.steps?.flatMap(({ content }) => content ?? []).find(({ type }) => type === "audio")?.data
  if (!sound) throw new Error(`Google couldn't make a sample: ${body.error?.message ?? response.status}`)
  return new Uint8Array(Buffer.from(sound, "base64"))
}
