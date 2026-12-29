// Mouthpiece's UI. A call lives in the composer it started from: the picked indicator
// above it, the user's words in the box, while it is empty, as they speak, and Stop
// talking in place of the talk button. While that composer is off screen, the call
// shows at the bottom of the sidebar.
import * as Menu from "@radix-ui/react-dropdown-menu"
import * as Popover from "@radix-ui/react-popover"
import * as Tooltip from "@radix-ui/react-tooltip"
import { Fragment, memo, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import {
  definePluginApp, experimental_Icon as Icon, experimental_threadDisplayTitle as displayTitle, experimental_ThreadTitleText as ThreadTitleText,
  experimental_useCommandShortcut as useCommandShortcut, experimental_useThread as useThread, useBbNavigate, useComposer,
} from "@get-bb/plugin-sdk/app"
import { cn } from "@/lib/utils"
import { addIndicator, CHANGED, indicators, registered, type Indicator, type Moment } from "@/indicator"
import { OWN, pick, picked, pickedIndicator } from "@/lib/indicators"
import { playSample, playVolume } from "@/lib/audio"
import { pretend } from "@/lib/pretend"
import { SILENCE } from "@/lib/sound"
import { themeColors } from "@/lib/theme"
import { setVolume, USUAL, useVolume } from "@/lib/volume"
import type { Voice } from "@/provider"
import { currentCall, endCall, isOn, levels, opened, repick, show, sounds, startCall, toggleMute, useCall, type CallState, type CallTarget } from "@/lib/session"

const MOUTHPIECE = "/api/v1/plugins/mouthpiece/http"

/** The command that starts and stops talking. */
const TOGGLE = "toggle-call"

type Composer = ReturnType<typeof useComposer>

/** What a composer's call button calls: its thread, or a thread its picks will start. */
function target(composer: Composer): CallTarget | null {
  const { scope } = composer
  if (scope.kind === "thread") return { threadId: scope.threadId }
  if (scope.kind !== "new-thread" || !scope.projectId) return null
  return { composerKey: composer.key, spawn: { ...composer.selection, projectId: scope.projectId } }
}

function isHere(call: CallState, composer: Composer) {
  const { scope } = composer
  if (!isOn(call)) return false
  return scope.kind === "thread" ? call.threadId === scope.threadId : call.composerKey === composer.key && call.threadId === null
}

function toggle(composer: Composer) {
  if (isHere(currentCall(), composer)) return endCall()
  const to = target(composer)
  if (to) void startCall(to)
}

// Whether the talk button was pressed with the keyboard: the button that takes its place then takes the focus too.
let refocus = false
const pressed = (event: MouseEvent) => { refocus = event.detail === 0 }
function useRefocus() {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (refocus) button.current?.focus()
    refocus = false
  }, [])
  return button
}

/** A button's tooltip, which looks and opens like BB's own. */
function Tip({ text, side = "top", children }: { text: string; side?: "top" | "bottom"; children: ReactElement }) {
  return (
    <Tooltip.Provider delayDuration={300} disableHoverableContent>
      <Tooltip.Root>
        {/* Focus opens it only when it came from the keyboard. */}
        <Tooltip.Trigger asChild onFocus={(event) => { if (!event.currentTarget.matches(":focus-visible")) event.preventDefault() }}>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side={side}
            sideOffset={4}
            collisionPadding={8}
            className={cn(
              "z-50 max-w-80 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground",
              "animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
            )}
          >
            {text}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}

const PART = "inline-flex cursor-pointer items-center transition-all duration-150 hover:bg-state-hover hover:duration-0 "
  + "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"

function CallButton() {
  const composer = useComposer()
  const call = useCall()
  if (!target(composer)) return null
  if (isHere(call, composer)) return <TalkControls call={call} />
  return <TalkButton composer={composer} />
}

/** Mute and stop. One control, so that mute isn't taken for BB's dictation button, which has the same icon. */
function TalkControls({ call, className }: { call: CallState; className?: string }) {
  const stop = useRefocus()
  return (
    <SettingsPopup button={stop}>
      <div className={cn("inline-flex h-8 shrink-0 items-stretch rounded-md border border-border text-foreground max-md:pointer-coarse:h-9", className)}>
        <Tip text={call.muted ? "Unmute" : "Mute"}>
          <button
            type="button"
            aria-label="Mute"
            aria-pressed={call.muted}
            onClick={toggleMute}
            className={cn(PART, "rounded-l-md border-r border-border px-2 aria-pressed:bg-state-active aria-pressed:text-muted-foreground")}
          >
            {call.muted ? <Glyph name="micOff" /> : <LiveMic connecting={call.phase === "connecting"} />}
          </button>
        </Tip>
        <button ref={stop} type="button" aria-description={HOW} onClick={(event) => { pressed(event); endCall() }} className={cn(PART, "grow justify-center rounded-r-md px-2.5 text-sm")}>
          Stop talking
        </button>
      </div>
    </SettingsPopup>
  )
}

/** Starts talking. Right-clicking it picks the voice, as right-clicking BB's dictation button beside it picks the microphone. */
function TalkButton({ composer }: { composer: Composer }) {
  const button = useRefocus()
  const label = composer.scope.kind === "thread" ? "Talk with this agent" : "Start a thread by talking"
  const shortcut = useCommandShortcut(TOGGLE)
  return (
    <SettingsPopup button={button}>
      <span className="inline-flex">
        <Tip text={`${label} · Right-click for settings`}>
          <button
            ref={button}
            type="button"
            aria-label={label}
            aria-description={HOW}
            aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
            onClick={(event) => { pressed(event); toggle(composer) }}
            // The same shape and hover as BB's dictation button beside it.
            className={cn(
              "inline-flex h-8 cursor-pointer items-center justify-center rounded-md px-2 transition-all duration-150 hover:duration-0",
              "max-md:pointer-coarse:h-9 max-md:pointer-coarse:px-3",
              "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring hover:bg-state-hover hover:text-foreground",
            )}
          >
            <Lips />
          </button>
        </Tip>
      </span>
    </SettingsPopup>
  )
}

const HOW = "Right-click or press Shift+F10 for settings"

/** Opens Mouthpiece's quick settings over its child, on a right-click or the keys for one. `button` has the focus after. */
function SettingsPopup({ button, children }: { button: RefObject<HTMLButtonElement | null>; children: ReactElement }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor
        asChild
        onContextMenu={(event) => { event.preventDefault(); setOpen(true) }}
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return
          event.preventDefault()
          setOpen(true)
        }}
      >
        {children}
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          // What BB's styles for a plugin, and its own popups, go by.
          data-bb-plugin-root=""
          data-bb-plugin="mouthpiece"
          data-bb-portaled-overlay=""
          aria-label="Mouthpiece"
          side="top"
          align="end"
          sideOffset={4}
          collisionPadding={8}
          onCloseAutoFocus={(event) => { event.preventDefault(); button.current?.focus() }}
          className={cn(
            "z-50 max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-lg outline-none",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          )}
        >
          <QuickSettings />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** The voice, and the way to the rest of Mouthpiece's settings. Laid out like BB's popup for the microphone. Not drawn again with every word of a talk. */
const QuickSettings = memo(function QuickSettings() {
  const navigate = useBbNavigate()
  const { status, note, choose, star, chooseProvider } = useVoices()
  const elsewhere = status && settingsOf(status.provider)
  const button = "inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors duration-150 hover:bg-state-hover hover:duration-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Mouthpiece</h2>
        <Popover.Close aria-label="Close" className={cn(button, "w-9")}><Icon name="X" className="size-4" /></Popover.Close>
      </div>
      {status && <ChoiceList label="Provider" choices={status.providers} chosen={status.provider.id} onChoose={chooseProvider} />}
      {note ? <p role="status" className="px-1 text-sm text-muted-foreground">{note}</p>
        : status && <ChoiceList key={status.provider.id} label="Voice" choices={status.voices} chosen={status.voice} onChoose={choose} onStar={star} samples={status.samples ? status.provider.id : undefined} />}
      <div className="space-y-2">
        <p className="px-1 text-xs font-medium text-muted-foreground">Volume</p>
        <div className="px-1"><VolumeSlider /></div>
      </div>
      <div className="space-y-2">
        {elsewhere && (
          <Popover.Close asChild>
            <a href={elsewhere} className={cn(button, "w-full border border-border")}>
              <Icon name="Settings" className="size-4" />
              {status.provider.name} settings
            </a>
          </Popover.Close>
        )}
        <Popover.Close onClick={() => navigate.experimental_toSettings()} className={cn(button, "w-full border border-border")}>
          <Icon name="Settings" className="size-4" />
          Mouthpiece settings
        </Popover.Close>
      </div>
    </div>
  )
})

/** How loud Mouthpiece is, with a mark where it is until the user changes it. */
function VolumeSlider({ className }: { className?: string }) {
  const at = useVolume()
  return (
    <div className={cn("flex h-8 items-center gap-3", className)}>
      <div className="relative flex min-w-0 flex-1 items-center">
        <div className="absolute inset-x-2 h-1 rounded-full bg-border"><div className="h-full rounded-full bg-foreground" style={{ width: `${at}%` }} /></div>
        {at !== USUAL && <div className="absolute inset-x-2"><div className="absolute top-2 h-1 w-px bg-muted-foreground" style={{ left: `${USUAL}%` }} /></div>}
        <input
          type="range"
          aria-label="Volume"
          min={0}
          max={100}
          step={5}
          value={at}
          onChange={(event) => setVolume(Number(event.target.value))}
          // Heard as it is let go. During a talk the voice itself tells.
          onPointerUp={() => { if (!isOn(currentCall())) playVolume() }}
          onKeyUp={(event) => { if (event.key !== "Tab" && !isOn(currentCall())) playVolume() }}
          className={cn(
            "relative h-4 w-full cursor-pointer appearance-none bg-transparent outline-none",
            "[&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-foreground",
            "[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-foreground",
            "focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-ring",
          )}
        />
      </div>
      <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{at}%</span>
    </div>
  )
}

/**
 * A list to pick from, with the picked one in view. A long one can be searched, and narrowed to a language when it has several.
 * With `onStar`, what the user starred comes first. With `samples`, the id of their provider, each voice can be heard.
 */
function ChoiceList({ label, choices, chosen, onChoose, onStar, samples }: Choosing & { onStar?: Star; samples?: string }) {
  const { heard, hear } = useSample(samples)
  const list = useRef<HTMLDivElement>(null)
  const languages = useMemo(() => languagesOf(choices), [choices])
  const [language, setLanguage] = useState(() => {
    const first = choices.find(({ id }) => id === chosen)?.language ?? navigator.language.split("-")[0]
    return languages.some(({ id }) => id === first) ? first : ""
  })
  const [query, setQuery] = useState("")
  const [all, setAll] = useState(false)
  // As it was when the list opened, so that starring a voice doesn't move the list under the pointer.
  const [first] = useState(() => new Set(choices.filter(({ starred }) => starred).map(({ id }) => id)))
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>("[data-chosen]")
    if (row) list.current!.scrollTop = row.offsetTop - (list.current!.clientHeight - row.offsetHeight) / 2
  }, [])
  const found = useMemo(() => search(choices, query), [choices, query])
  // A voice of no language in particular goes with any, and a starred one is wanted whatever its language.
  const spoken = found.filter((voice) => first.has(voice.id) || !language || !voice.language || voice.language === language)
  const shown = all || query ? spoken : spoken.filter((voice) => !voice.more || first.has(voice.id) || voice.id === chosen)
  const starred = shown.filter(({ id }) => first.has(id))
  const groups = [...(starred.length ? [{ accent: "Starred", voices: starred }] : []), ...grouped(shown.filter(({ id }) => !first.has(id)))]
  const narrow = (change: () => void) => { change(); list.current?.scrollTo({ top: 0 }) }
  const field = "h-8 min-w-0 rounded-md border border-border bg-transparent px-2.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
  return (
    <div className="space-y-2">
      <p className="px-1 text-xs font-medium text-muted-foreground">{label}</p>
      {choices.length > LONG && (
        <div className="flex gap-2">
          <input
            type="search"
            value={query}
            onChange={(event) => narrow(() => setQuery(event.target.value))}
            aria-label="Search voices"
            placeholder="Search"
            className={cn(field, "flex-1 [&::-webkit-search-cancel-button]:hidden")}
          />
          {languages.length > 1 && (
            <select value={language} onChange={(event) => narrow(() => setLanguage(event.target.value))} aria-label="Language" className={cn(field, "w-32 cursor-pointer bg-popover")}>
              <option value="">All languages</option>
              {languages.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
        </div>
      )}
      <div ref={list} role="group" aria-label={label} className={cn("relative space-y-1 overflow-y-auto rounded-lg border border-border p-1", choices.length > LONG ? "h-56" : "max-h-64")}>
        {!shown.length && (
          <p className="px-3 py-2.5 text-sm text-muted-foreground">
            No voices match. {language && found.length > 0 && <button type="button" onClick={() => setLanguage("")} className={LINK}>Search all languages</button>}
          </p>
        )}
        {groups.map(({ accent, voices }) => (
          <Fragment key={accent}>
            {groups.length > 1 && <p className="px-3 pb-1 pt-2 text-xs text-muted-foreground">{accent || "Other"}</p>}
            {voices.map((voice) => (
              <div
                key={voice.id}
                data-chosen={voice.id === chosen || undefined}
                className={cn(
                  "group/row flex min-h-11 items-stretch rounded-md transition-colors hover:bg-state-hover data-[chosen]:bg-state-active",
                  // Thousands of rows cost nothing until they are in view.
                  "[contain-intrinsic-size:auto_2.75rem] [content-visibility:auto]",
                )}
              >
                <button
                  type="button"
                  aria-pressed={voice.id === chosen}
                  title={voice.description ?? undefined}
                  onClick={() => { if (voice.id !== chosen) onChoose(voice.id) }}
                  className={cn("flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md pl-3 text-left text-sm", onStar ? "pr-1" : "pr-3", ROW_FOCUS)}
                >
                  <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className="shrink-0">{voice.name || voice.id}</span>
                    <span className="truncate text-xs text-muted-foreground">{voice.description}</span>
                  </span>
                  {voice.id === chosen && <Icon name="Check" className="size-4 shrink-0" />}
                </button>
                {samples && (
                  <button
                    type="button"
                    aria-label={`${heard?.id === voice.id ? "Stop" : "Hear"} ${voice.name || voice.id}`}
                    onClick={() => hear(voice.id)}
                    className={cn(ROW_BUTTON, "opacity-0 group-hover/row:opacity-35 [@media(hover:none)]:opacity-35", heard?.id === voice.id && (heard.playing ? "!opacity-100" : "animate-pulse !opacity-100"))}
                  >
                    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path fill={heard?.id === voice.id ? "currentColor" : "none"} d="M11 5 6.5 9H3v6h3.5l4.5 4z" />
                      <path d="M15 9.2a4 4 0 0 1 0 5.6M18 6.5a8 8 0 0 1 0 11" />
                    </svg>
                  </button>
                )}
                {onStar && (
                  <button
                    type="button"
                    aria-label={`Star ${voice.name || voice.id}`}
                    aria-pressed={!!voice.starred}
                    onClick={() => onStar(voice.id, !voice.starred)}
                    className={cn(ROW_BUTTON, "opacity-35 aria-pressed:opacity-100")}
                  >
                    <svg viewBox="0 0 24 24" className="size-4" fill={voice.starred ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden><path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" /></svg>
                  </button>
                )}
              </div>
            ))}
          </Fragment>
        ))}
        {shown.length < spoken.length && (
          <button type="button" onClick={() => setAll(true)} className={cn("min-h-11 w-full cursor-pointer rounded-md px-3 text-left text-sm text-muted-foreground hover:bg-state-hover hover:text-foreground", ROW_FOCUS)}>
            Show all {spoken.length.toLocaleString()} voices
          </button>
        )}
      </div>
    </div>
  )
}

const ROW_FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"

/** A small button at the end of a row. */
const ROW_BUTTON = cn("flex w-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-opacity hover:!opacity-100 focus-visible:!opacity-100", ROW_FOCUS)

/** Plays samples of a provider's voices, one at a time. `heard` is the one on now: it is loading until it is `playing`. */
function useSample(provider: string | undefined) {
  const [heard, setHeard] = useState<{ id: string; playing: boolean } | null>(null)
  const on = useRef<AbortController | null>(null)
  useEffect(() => () => on.current?.abort(), [])
  const hear = (id: string) => {
    on.current?.abort()
    if (!provider || heard?.id === id) return setHeard(null)
    const { signal } = on.current = new AbortController()
    setHeard({ id, playing: false })
    const file = fetch(`${MOUTHPIECE}/sample?${new URLSearchParams({ provider, voice: id })}`, { signal }).then(async (response) => {
      if (!response.ok) throw new Error((await response.json()).error)
      return response.arrayBuffer()
    })
    playSample(file, signal, () => setHeard({ id, playing: true }))
      .catch((error: Error) => { if (!signal.aborted) toast.error(error.message) })
      .finally(() => { if (!signal.aborted) setHeard(null) })
  }
  return { heard, hear }
}

/** A list longer than this can be searched. */
const LONG = 12

/** The choices that have every word of a search somewhere. */
function search(choices: Choice[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length ? choices.filter(({ name, description, accent }) => {
    const text = `${name} ${description ?? ""} ${accent ?? ""}`.toLowerCase()
    return words.every((word) => text.includes(word))
  }) : choices
}

/** The languages that some voices are made for, by name. */
function languagesOf(choices: Choice[]) {
  const names = new Intl.DisplayNames([navigator.language], { type: "language" })
  return [...new Set(choices.flatMap(({ language }) => language ?? []))]
    .map((id) => ({ id, name: names.of(id) ?? id }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The open microphone, which fills up as it hears the user, and pulses until it does. */
function LiveMic({ connecting }: { connecting: boolean }) {
  const heard = useRef<SVGRectElement>(null), capsule = useId()
  useEffect(() => {
    let level = 0, frame = 0
    const tick = () => {
      level += ((connecting ? 0 : loudness(levels().mic)) - level) * 0.3
      heard.current?.setAttribute("y", String(15 - 12 * level))
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [connecting])
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-4", connecting && "animate-pulse")} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <clipPath id={capsule}><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" /></clipPath>
      <rect ref={heard} x="9" y="15" width="6" height="12" fill="currentColor" stroke="none" clipPath={`url(#${capsule})`} />
      <path d={GLYPHS.mic} />
    </svg>
  )
}

/** Loudness is roughly the square root of level: quiet speech still shows. */
const loudness = (level: number) => Math.min(1, Math.sqrt(level) * 2.8)

/** The new-thread composers on screen. */
const composing = new Set<string>()

/** Above the composer that holds the call: what the voice is saying, over the indicator. The rest shows by itself: the thread has the agent's work, and the button the microphone. */
function CallStage() {
  const composer = useComposer()
  const call = useCall()
  const here = isHere(call, composer)
  const stage = useRef<HTMLDivElement>(null)
  const { current } = useIndicators()
  useHeardInComposer(stage, here ? call.heard : "")
  useEffect(() => {
    if (!here) return
    show(1)
    return () => show(-1)
  }, [here])
  const isNew = composer.scope.kind === "new-thread"
  useEffect(() => {
    if (!isNew) return
    composing.add(composer.key)
    return () => { composing.delete(composer.key) }
  }, [isNew, composer.key])
  // Until the first words start the thread, it starts with whatever is picked by then.
  const to = here && isNew ? target(composer) : null
  useEffect(() => { if (to && "spawn" in to) repick(to.spawn) })
  // A typed message has started the thread instead. Words not sent yet would start a second one.
  useEffect(() => here && isNew ? composer.onSubmitted(() => endCall(true)) : undefined, [here, isNew, composer])
  if (!here) return null
  // As tall whatever it says, so the thread above doesn't move while you talk. It closes BB's gap to what is below it,
  // the box or what BB shows over that, such as queued messages, and draws over the shadow that casts.
  return (
    <div ref={stage} className="relative z-20 -mb-2 px-6 text-center">
      {!current.drawsWords && (
        // Too long to fit, it shows its end: the words being said now.
        <div className="flex h-5 justify-end overflow-hidden whitespace-nowrap text-sm text-foreground/90 [mask-image:linear-gradient(to_right,transparent,black_2rem)]">
          <p className="w-max min-w-full shrink-0">{speaking(call)}</p>
        </div>
      )}
      {/* Faint until the voice hears the user. */}
      <div className={cn("transition-opacity duration-500", call.phase === "connecting" && "opacity-40")}><Stage indicator={current} call={call} /></div>
      {/* BB draws no plugin buttons in a collapsed box, as on a phone. */}
      {composer.layout === "compact" && <div className="flex justify-center py-1.5"><TalkControls call={call} /></div>}
    </div>
  )
}

// What the user is saying shows in the box where its hint is, so only while the box is empty. It is never the
// draft: they can type and send as ever, and what they say goes to the agent from Mouthpiece.
function useHeardInComposer(stage: RefObject<HTMLElement | null>, heard: string) {
  useEffect(() => {
    const composer = stage.current?.closest<HTMLElement>("[data-app-composer]")
    if (!composer || !heard) return
    composer.dataset.mouthpieceHeard = ""
    composer.style.setProperty("--mouthpiece-heard", JSON.stringify(heard.replace(/\s+/g, " ")))
    // Too long for the box, it shows its end: the words being said now.
    const text = composer.querySelector(".is-editor-empty")?.closest("[data-promptbox-editor-scroll]")
    text?.scrollTo(0, text.scrollHeight)
    return () => {
      delete composer.dataset.mouthpieceHeard
      composer.style.removeProperty("--mouthpiece-heard")
    }
  }, [stage, heard])
}

/** Every indicator there is, and the picked one. */
function useIndicators() {
  const [, redraw] = useReducer((times: number) => times + 1, 0)
  useEffect(() => {
    addEventListener(CHANGED, redraw)
    return () => removeEventListener(CHANGED, redraw)
  }, [])
  return { all: [...indicators().values()], current: pickedIndicator() }
}

/** The picked indicator, moving with the talk. */
function Stage({ indicator, call }: { indicator: Indicator; call: CallState }) {
  const latest = useRef(call)
  latest.current = call
  return <Drawn indicator={indicator} now={() => {
    const { mic, voice } = levels(), heard = sounds(), { phase, muted, agent, voice: line } = latest.current
    const unheard = muted || phase === "connecting"
    return {
      you: unheard ? 0 : loudness(mic),
      voice: loudness(voice),
      state: phase === "connecting" ? "connecting" : line && !line.done ? "speaking" : muted ? "muted" : agent === "working" ? "working" : "listening",
      words: speaking(latest.current),
      spectrum: (of, bands) => (of === "you" && unheard ? SILENCE : heard[of]).spectrum(bands),
      wave: (of, points) => (of === "you" && unheard ? SILENCE : heard[of]).wave(points),
    }
  }} />
}

const STATES: Record<Moment["state"], string> = { connecting: "Connecting", listening: "Listening", working: "Working", speaking: "Speaking", muted: "Muted" }

/** An indicator, or a word for someone who asked their system for less motion. */
function Drawn({ indicator, now }: { indicator: Indicator; now: () => Omit<Moment, "colors"> }) {
  const element = useRef<HTMLDivElement>(null), latest = useRef(now)
  latest.current = now
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches
  useEffect(() => {
    if (still) return
    try {
      const at = element.current!
      return indicator.draw(at, () => ({ ...latest.current(), colors: themeColors(at) }))
    } catch (error) {
      // Another plugin's, and broken. Without it, Mouthpiece's own is drawn.
      console.error(`Mouthpiece could not draw the indicator ${indicator.id}`, error)
      element.current!.replaceChildren()
      registered().delete(indicator)
      dispatchEvent(new Event(CHANGED))
    }
  }, [indicator, still])
  if (still) return <p className="py-2 text-center text-sm text-muted-foreground">{STATES[now().state]}</p>
  return <div ref={element} aria-hidden />
}

/** The sentence the voice is saying now, or "". */
function speaking({ phase, voice }: CallState) {
  return phase === "live" && voice && !voice.done ? voice.text.trim().split(/(?<=[.!?])\s+/).at(-1) ?? "" : ""
}

const LISTS = "[data-sidebar=content]"
const LOOK_MS = 100

/**
 * Where a call shows while its composer is off screen: below the list in whichever of BB's sidebars is open, or
 * "floating" with none, as on a phone. BB has a slot for this in its main sidebar only, so Mouthpiece finds the list itself.
 */
function usePlace(away: boolean, talking: boolean) {
  const [place, setPlace] = useState<HTMLElement | "floating" | null>(null)
  // The sidebar opens when the user leaves the thread. If they close it then, it stays closed for the rest of the talk.
  const keepClosed = useRef(false)
  useEffect(() => { if (!talking) keepClosed.current = false }, [talking])
  useEffect(() => {
    if (!away) return
    const host = document.createElement("div")
    // Mouthpiece's styles reach only what is marked as its own.
    host.setAttribute("data-bb-plugin-root", "")
    host.setAttribute("data-bb-plugin", "mouthpiece")
    // The page color indicators draw with is the sidebar's here.
    host.style.setProperty("--canvas", "var(--sidebar)")
    let wasOpen = false
    const look = () => {
      const list = Array.from(document.querySelectorAll(LISTS)).find((list) => !list.closest("[role=dialog]") && list.checkVisibility({ visibilityProperty: true }))
      if (list) {
        wasOpen = true
        if (list.nextSibling !== host) list.after(host)
        return setPlace(host)
      }
      const closed = matchMedia("(min-width: 768px)").matches && document.querySelector<HTMLElement>("[data-sidebar=trigger][aria-expanded=false]")
      if (closed && wasOpen) keepClosed.current = true
      if (closed && !keepClosed.current) {
        wasOpen = true
        return closed.click()
      }
      setPlace("floating")
    }
    // Not at once: going from one page to another can leave no composer on screen for a moment.
    let every: ReturnType<typeof setInterval>
    const first = setTimeout(() => { look(); every = setInterval(look, LOOK_MS) }, 300)
    return () => {
      clearTimeout(first)
      clearInterval(every)
      host.remove()
      setPlace(null)
    }
  }, [away])
  return place
}

/** The call while its composer is off screen. */
function CallElsewhere() {
  const call = useCall()
  const navigate = useBbNavigate()
  const { current } = useIndicators()
  const place = usePlace(isOn(call) && call.shown === 0, isOn(call))
  // A call from the new-thread composer started its thread: go there, as sending a message would, unless the user has gone elsewhere.
  useEffect(() => {
    if (!call.started) return
    if (composing.has(call.started.composerKey ?? "")) navigate.toThread(call.started.threadId)
    opened()
  }, [call.started, navigate])
  // For a screen reader, which can't see the button change.
  const status = <p role="status" className="sr-only">{call.phase === "connecting" ? "Connecting" : isOn(call) ? "Talking" : ""}</p>
  if (!place || !isOn(call)) return status
  const back = () => call.threadId ? navigate.toThread(call.threadId) : navigate.toCompose()
  const title = (
    <span className="flex items-center gap-2 text-sm">
      <span className="min-w-0 flex-1 truncate">{call.threadId ? <CallTitle threadId={call.threadId} /> : "New thread"}</span>
      <Glyph name="arrow" />
    </span>
  )
  const link = "cursor-pointer rounded-md text-left text-sidebar-foreground/80 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
  if (place === "floating") return (
    <div
      className={cn(
        "fixed top-14 left-1/2 z-50 flex w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 items-center gap-3",
        "rounded-xl border border-border bg-popover p-2 pl-3 shadow-lg animate-in fade-in slide-in-from-top-2 duration-200",
      )}
    >
      {status}
      <button type="button" onClick={back} className={cn(link, "min-w-0 flex-1")}>{title}</button>
      <TalkControls call={call} />
    </div>
  )
  return (
    <>
      {status}
      {createPortal(
        <div className="flex flex-col border-t border-border px-4 pt-2.5 pb-3 animate-in fade-in duration-200">
          <button type="button" onClick={back} className={link}>
            {title}
            <div className={cn("mt-1 transition-opacity duration-500", call.phase === "connecting" && "opacity-40")}><Stage indicator={current} call={call} /></div>
          </button>
          <TalkControls call={call} className="flex" />
        </div>,
        place,
      )}
    </>
  )
}

function CallTitle({ threadId }: { threadId: string }) {
  const { thread } = useThread(threadId)
  return thread ? <ThreadTitleText title={displayTitle(thread)} /> : "Thread"
}

// BB's icon set has no muted microphone, so Mouthpiece draws its own.
const GLYPHS = {
  arrow: "M5 12h14M13 6l6 6-6 6",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3",
  micOff: "M15 9.4V6a3 3 0 0 0-5.7-1.3M9 9v3a3 3 0 0 0 5.1 2.1M19 11a7 7 0 0 1-1.1 3.8M5 11a7 7 0 0 0 11.2 5.6M12 18v3M3 3l18 18",
}

function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={GLYPHS[name]} />
    </svg>
  )
}

/** Mouthpiece's icon in five bars, with the lips barely parted: its nine, its teeth and the open mouth blur at this size. */
function Lips() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={5.6} strokeLinecap="round">
      <path d="M8 23v4.2M8 35.8V40M20 9v18.2M20 35.8V49M32 17v10.2M32 35.8V53M44 9v18.2M44 35.8V49M56 23v4.2M56 35.8V40" />
    </svg>
  )
}

type Provider = { id: string; name: string; pluginId?: string }
type Status = { available: boolean; problem: string | null; provider: Provider; providers: Provider[]; voices: (Voice & { starred: boolean })[]; voice: string | null; samples?: boolean }

/** In Mouthpiece's settings, below the ones BB draws. */
function MouthpieceSettings() {
  return (
    <div className="flex flex-col gap-6 rounded-lg border border-border p-4">
      <IndicatorSettings />
      <VoiceSettings />
      <Row label="Volume"><VolumeSlider className="w-52" /></Row>
    </div>
  )
}

const LINK = "cursor-pointer rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"

/** The settings page of the plugin a provider comes from, when that is another one than Mouthpiece. */
const settingsOf = ({ pluginId }: Provider) => pluginId && pluginId !== "mouthpiece" ? `/settings/plugins/${pluginId}` : null

/** Opens a new thread with a message begun, for the user to finish: an agent makes it. extend-mouthpiece, a skill of Mouthpiece's, tells it how. */
function AskAgent({ children, message }: { children: string; message: string }) {
  const navigate = useBbNavigate()
  return (
    <button
      type="button"
      onClick={() => navigate.toCompose({ initialPrompt: message, focusPrompt: true })}
      className={LINK}
    >
      {children}
    </button>
  )
}

/** What moves over the message box, shown as it moves. */
function IndicatorSettings() {
  const { all, current } = useIndicators()
  const choose = (id: string) => {
    const before = picked
    pick(id)
    fetch(`${MOUTHPIECE}/indicator`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ indicator: id }) })
      .then((response) => { if (!response.ok) pick(before) }, () => pick(before))
  }
  return (
    <div>
      <Row label="Visual indicator" description={<>Shows above the composer or on the sidebar when away from the thread. <AskAgent message="Make a talk indicator for the Mouthpiece plugin that looks like ">Make your own</AskAgent></>}>
        <Picker label="Visual indicator" choices={all} chosen={current.id} onChoose={choose} />
      </Row>
      {/* On the top edge of a message box, as it is while talking. */}
      <div className="mt-3" aria-hidden>
        <div className="flex h-[72px] flex-col justify-end px-6"><Drawn indicator={current} now={pretend} /></div>
        <div className="h-8 rounded-t-xl border border-b-0 border-border [mask-image:linear-gradient(black,transparent)]" />
      </div>
    </div>
  )
}

/** What Mouthpiece last said of its voices, so that they show at once the next time. */
let known: Status | null = null

/** Who makes the voices, the one the user hears, and how to pick others. `note` is what to show in place of the voices. */
function useVoices() {
  const [status, setStatus] = useState(known)
  const [note, setNote] = useState<string | null>(known ? noteFor(known) : "Loading voices")
  // An answer from before the user's latest pick is out of date.
  const picks = useRef(0)
  const show = (status: Status) => { known = status; setStatus(status); setNote(noteFor(status)) }
  const fail = () => setNote("Mouthpiece isn't responding. Check that it's on, then reload the page.")
  const load = () => {
    const before = picks.current
    return fetch(`${MOUTHPIECE}/status?${new URLSearchParams({ locale: navigator.language })}`).then((response) => { if (!response.ok) throw new Error(); return response.json() })
      .then((status) => { if (before === picks.current) show(status) }, () => { if (before === picks.current) fail() })
  }
  // Again when the user comes back, as from signing in to Codex in a terminal.
  useEffect(() => {
    void load()
    addEventListener("focus", load)
    return () => removeEventListener("focus", load)
  }, [])

  const save = (choice: { provider: string; voice?: string; starred?: boolean }, to = "choose") =>
    fetch(`${MOUTHPIECE}/${to}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...choice, locale: navigator.language }) })
  const choose = (voice: string) => {
    if (!status) return
    const pick = ++picks.current
    const undo = () => { if (pick === picks.current) show(status) }
    show({ ...status, voice })
    save({ provider: status.provider.id, voice }).then((response) => { if (!response.ok) undo() }, undo)
  }
  const star: Star = (id, starred) => {
    if (!known) return
    picks.current++
    // From the latest, since two can be starred before this is drawn again.
    show({ ...known, voices: known.voices.map((voice) => voice.id === id ? { ...voice, starred } : voice) })
    // What was really kept, if this wasn't.
    save({ provider: known.provider.id, voice: id, starred }, "star").then((response) => { if (!response.ok) void load() }, fail)
  }
  const chooseProvider = (id: string) => {
    const provider = status?.providers.find((provider) => provider.id === id)
    if (!status || !provider) return
    picks.current++
    setStatus({ ...status, provider, voices: [], voice: null })
    setNote("Loading voices")
    void save({ provider: id }).then(load, fail)
  }
  return { status, note, choose, star, chooseProvider, reload: load }
}

function noteFor({ available, problem, voices, provider }: Status) {
  if (!available) return problem
  return voices.length ? null : `No voices to choose from. Talking uses the default voice of ${provider.name}.`
}

/** The voice, in Mouthpiece's settings. */
function VoiceSettings() {
  const { status, note, choose, star, chooseProvider, reload } = useVoices()
  if (!status) return <p className="text-sm text-muted-foreground">{note}</p>
  const elsewhere = settingsOf(status.provider)
  const settings = elsewhere && <a href={elsewhere} className={LINK}>{note ? "Open settings" : `${status.provider.name} settings`}</a>
  return (
    <>
      <Row label="Provider" description={<>The voice model used. The GPT-Live option uses Codex (through the official app-server) and uses sub usage. <AskAgent message="Add a voice provider to the Mouthpiece plugin for ">Add your own provider</AskAgent></>}>
        <Picker label="Provider" choices={status.providers} chosen={status.provider.id} onChoose={chooseProvider} />
      </Row>
      {status.provider.id === "gemini-live" && <GeminiSettings onKey={reload} />}
      {note ? <p className="text-sm text-muted-foreground">{note.replace(" in Mouthpiece's settings", "")} {settings}</p> : (
        <Row label="Voice" description={settings}>
          <VoicePicker key={status.provider.id} choices={status.voices} chosen={status.voice} onChoose={choose} onStar={star} samples={status.samples ? status.provider.id : undefined} />
        </Row>
      )}
    </>
  )
}

/** The voice's name, which opens the list of them all. */
function VoicePicker({ choices, chosen, onChoose, onStar, samples }: Omit<Choosing, "label"> & { onStar: Star; samples?: string }) {
  const [open, setOpen] = useState(false)
  const current = choices.find(({ id }) => id === chosen)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger aria-label={`Voice: ${current?.name ?? "none"}`} className={PICKER}><Picked choice={current} /></Popover.Trigger>
      {/* Not in a portal, as in Picker. */}
      <Popover.Content align="end" sideOffset={4} collisionPadding={8} className="z-50 w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg outline-none">
        <ChoiceList label="Voice" choices={choices} chosen={chosen} onChoose={(id) => { onChoose(id); setOpen(false) }} onStar={onStar} samples={samples} />
      </Popover.Content>
    </Popover.Root>
  )
}

/** What only Gemini needs. */
function GeminiSettings({ onKey }: { onKey: () => void }) {
  const [saved, setSaved] = useState<{ hasKey: boolean; thinking: string } | null>(null)
  const [key, setKey] = useState("")
  const [failed, setFailed] = useState(false)
  const ask = (change?: { key?: string; thinking?: string }) =>
    fetch(`${MOUTHPIECE}/gemini`, change && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) })
      .then((response) => { if (!response.ok) throw new Error(); return response.json() })
      .then((now) => { setSaved(now); setFailed(false); if (change?.key !== undefined) { setKey(""); onKey() } }, () => setFailed(true))
  useEffect(() => { void ask() }, [])
  if (!saved) return failed ? <p className="text-sm text-muted-foreground">Couldn't load Gemini's settings. Reload the page.</p> : null
  const button = "h-7 cursor-pointer rounded-md border border-border px-2.5 text-xs font-medium hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
  return (
    <>
      <Row label="Gemini API key" description={<>Make one in <a href="https://aistudio.google.com/api-keys" target="_blank" rel="noreferrer" className={LINK}>Google AI Studio</a>. Google will charge for usage.{failed && " Couldn't save that. Try again."}</>}>
        {saved.hasKey ? (
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon name="Check" className="size-3.5" />Saved</span>
            <button type="button" onClick={() => void ask({ key: "" })} className={button}>Remove</button>
          </div>
        ) : (
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (key.trim()) void ask({ key }) }}>
            <input
              type="password"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              aria-label="Gemini API key"
              placeholder="Paste your key"
              autoComplete="off"
              className="h-7 w-44 rounded-md border border-border bg-transparent px-2.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
            />
            <button type="submit" disabled={!key.trim()} className={button}>Save</button>
          </form>
        )}
      </Row>
      <Row label="Thinking level" description="How long the speech model thinks, the underlying agent does the real thinking so minimal is usually enough.">
        <Picker label="Thinking level" choices={THINKING} chosen={saved.thinking} onChoose={(thinking) => void ask({ thinking })} />
      </Row>
    </>
  )
}

const THINKING = [{ id: "minimal", name: "Minimal" }, { id: "low", name: "Low" }, { id: "medium", name: "Medium" }, { id: "high", name: "High" }]

function Row({ label, description, children }: { label: string; description?: ReactNode; children: ReactNode }) {
  return (
    <div className={cn("flex flex-wrap justify-between gap-x-4 gap-y-2", description ? "items-start" : "items-center")}>
      <div className="min-w-56 flex-1">
        <div className="text-sm text-foreground">{label}</div>
        {description && <div className="mt-0.5 text-xs leading-snug text-subtle-foreground/75">{description}</div>}
      </div>
      {children}
    </div>
  )
}

/** Voices, or anything else with a name. */
type Choice = Provider & Partial<Voice> & { starred?: boolean }
type Star = (id: string, starred: boolean) => void
type Choosing = { label: string; choices: Choice[]; chosen: string | null; onChoose: (id: string) => void }

/** Voices by accent: the user's language first, then the others, then voices of none, such as a seasonal one. */
function grouped(choices: Choice[]) {
  const place = (voice: Choice) => voice.language === navigator.language.split("-")[0] ? 0 : voice.language ? 1 : 2
  const voices = [...choices].sort((a, b) => place(a) - place(b))
  return [...new Set(voices.map((voice) => voice.accent ?? ""))].map((accent) => ({ accent, voices: voices.filter((voice) => (voice.accent ?? "") === accent) }))
}

const PICKER = "flex h-7 min-w-44 max-w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-border px-2.5 text-xs font-medium text-foreground outline-none hover:bg-state-hover focus-visible:ring-1 focus-visible:ring-ring"

/** What is picked now, on the button that opens the others. */
function Picked({ choice }: { choice?: Choice }) {
  return (
    <>
      <span className="truncate">{choice ? choice.name || choice.id : "Choose one"}</span>
      <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m4 6 4 4 4-4" /></svg>
    </>
  )
}

/** A dropdown to pick from. */
function Picker({ label, choices, chosen, onChoose }: Choosing) {
  const current = choices.find((voice) => voice.id === chosen)
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={`${label}: ${current?.name ?? "none"}`} className={PICKER}><Picked choice={current} /></Menu.Trigger>
      {/* Not in a portal, since Mouthpiece's styles stop at its own part of the page. */}
      <Menu.Content align="end" sideOffset={4} className="z-50 max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] w-80 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
        <Menu.RadioGroup value={chosen ?? undefined} onValueChange={onChoose}>
          {choices.map(({ id, name }) => (
            <Menu.RadioItem key={id} value={id} className="relative flex cursor-pointer select-none items-baseline rounded-md py-1.5 pl-8 pr-3 text-sm outline-none data-[highlighted]:bg-state-hover">
              <Menu.ItemIndicator className="absolute left-2.5">✓</Menu.ItemIndicator>
              {name}
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </Menu.Content>
    </Menu.Root>
  )
}

// BB lays out plugin buttons before its own composer controls (the Compact
// pill, dictation, send), with no way to choose. Mouthpiece belongs beside
// dictation, so flex order moves it there: after everything else, before the
// row's last two controls.
const STYLE = `
[data-plugin-composer-action-plugin="mouthpiece"] > [data-plugin-composer-action] { order: 1; }
:has(> [data-plugin-composer-action-plugin="mouthpiece"]) > :nth-last-child(-n + 2) { order: 2; }
/* The words being heard, in place of the empty box's hint, over as many lines as they take. */
[data-mouthpiece-heard] .ProseMirror:has(> p.is-editor-empty:first-child) { caret-color: transparent; }
[data-mouthpiece-heard] .ProseMirror p.is-editor-empty:first-child { display: flow-root; }
[data-mouthpiece-heard] .ProseMirror p.is-editor-empty:first-child::before { content: var(--mouthpiece-heard) !important; height: auto; font-style: italic; }
`

export default definePluginApp((app) => {
  const style = document.getElementById("mouthpiece-style") ?? document.head.appendChild(document.createElement("style"))
  style.id = "mouthpiece-style"
  style.textContent = STYLE
  app.composer.customize({
    id: "mouthpiece",
    scopes: ["thread", "new-thread"],
    actions: [{ id: "call", component: CallButton }],
    banners: [{ id: "stage", chrome: "bare", component: CallStage }],
  })

  app.composer.experimental_registerCommand({
    id: TOGGLE,
    title: "Start or stop talking with this agent (Mouthpiece plugin)",
    // Rebind or clear it in Settings → Keyboard.
    defaultShortcut: { key: "s", control: true, shift: true },
    scopes: ["thread", "new-thread"],
    run({ composer }) {
      toggle(composer)
    },
  })

  app.slots.settingsSection({
    id: "voices",
    component: MouthpieceSettings,
  })

  for (const indicator of OWN) addIndicator(app, indicator)
  void fetch(`${MOUTHPIECE}/indicator`).then((response) => response.json()).then(({ indicator }) => { if (indicator) pick(indicator) }, () => {})

  app.slots.experimental_appOverlay({ id: "call", component: CallElsewhere })
})
