/**
 * UniThroat · Play the Voice (v1)
 *
 * Interactive playable-voice stage inside Sing mode (`?mode=sing`):
 * - Loops the fixed 3.0 s "You came back." score ("atlas-120-0")
 * - Press & hold M (hum), O (round), or X (closed lips + shut nose) via mouse, touch, or keyboard
 * - Captures exact audio-thread press/release timestamps via Worklet gestureAck
 * - Auto-replays recorded gestures on the next loop, switches M/F voices, plays & exports 3-voice Choir WAV,
 *   and exports/imports canonical 67-byte JSON gesture files (persisted across refresh)
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { engine } from "../../audio/AudioEngine.ts";
import { trackEvent } from "../analytics.ts";
import { chimeraModule } from "../../wasm/chimera.ts";
import { CONTROL_KEYS } from "../../wasm/wire.ts";
import {
  ACTION_FROM_KEY,
  ATLAS_HUM_SAMPLE,
  ATLAS_LYRICS,
  ATLAS_SCORE_ID,
  PERFORMANCE_LOOP_SECONDS,
  PERFORMANCE_TAG_BASE,
  PERFORMANCE_TICKS,
  PERFORMANCE_VERSION,
  bodyMixForPerformance,
  buildAtlasPlan,
  buildLiveActionGesture,
  canonicalizeEvents,
  decodePerformanceHash,
  encodePerformanceHash,
  parsePerformance,
  performanceBodyFromMix,
  renderChoirOffline,
  secToTick,
  serializePerformance,
  tickToSec,
  type ActivePerformanceAction,
  type PerformanceBody,
  type PerformanceEvent,
  type PerformanceFile,
} from "../../song/performance.ts";
import { useStore } from "../store.ts";
import { stopSinging } from "../singing.ts";
import { uiText, useUiLang } from "../i18n.ts";

const STORAGE_KEY = "chimera:playable-performance:v1";
const LIP_AP_IDX = CONTROL_KEYS.indexOf("lipAp");

function loadStoredPerformance(): PerformanceFile | null {
  try {
    if (typeof window !== "undefined" && window.location.hash) {
      const fromHash = decodePerformanceHash(window.location.hash);
      if (fromHash) return fromHash;
    }
  } catch {
    // ignore malformed hash
  }
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return parsePerformance(raw);
  } catch {
    return null;
  }
}

function saveStoredPerformance(perf: PerformanceFile): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, serializePerformance(perf));
    }
  } catch {
    // ignore private browsing / quota errors
  }
}

interface SpanBar {
  action: ActivePerformanceAction;
  t0: number;
  t1: number;
}

function eventsToSpans(events: readonly PerformanceEvent[]): SpanBar[] {
  const spans: SpanBar[] = [];
  let cur: { action: ActivePerformanceAction; t0: number } | null = null;
  for (const [tick, act] of events) {
    const t = tickToSec(tick);
    if (act === 0) {
      if (cur && t > cur.t0) spans.push({ action: cur.action, t0: cur.t0, t1: t });
      cur = null;
    } else if (!cur || cur.action !== act) {
      if (cur && t > cur.t0) spans.push({ action: cur.action, t0: cur.t0, t1: t });
      cur = { action: act, t0: t };
    }
  }
  if (cur && PERFORMANCE_LOOP_SECONDS > cur.t0) {
    spans.push({ action: cur.action, t0: cur.t0, t1: PERFORMANCE_LOOP_SECONDS });
  }
  return spans;
}

export function PlayableVoiceCard() {
  const start = useStore((s) => s.start);
  const body = useStore((s) => s.body);
  const setBody = useStore((s) => s.setBody);
  const t = uiText(useUiLang()).playable;

  const initial = useMemo(() => loadStoredPerformance(), []);
  const [perfBody, setPerfBody] = useState<PerformanceBody>(() => initial?.body ?? performanceBodyFromMix(body));
  const [events, setEvents] = useState<PerformanceEvent[]>(() => initial?.events ?? []);
  const [looping, setLooping] = useState(false);
  const [choirPlaying, setChoirPlaying] = useState(false);
  const [choirBusy, setChoirBusy] = useState(false);
  const [activeAction, setActiveAction] = useState<ActivePerformanceAction | null>(null);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [liveMouth, setLiveMouth] = useState({ lipAp: 0, velumPort: 0 });
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const loopingRef = useRef(false);
  loopingRef.current = looping;
  const perfBodyRef = useRef(perfBody);
  perfBodyRef.current = perfBody;
  const eventsRef = useRef(events);
  eventsRef.current = events;

  // Live loop & audio-thread timing state
  const loopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loopPlanIdRef = useRef<number | null>(null);
  const loopT0Ref = useRef<number | null>(null);
  const tagSeqRef = useRef(0);
  const startSeqRef = useRef(0);
  const pendingKeyRef = useRef<ActivePerformanceAction | null>(null);
  const heldRef = useRef<{ action: ActivePerformanceAction; tag: number } | null>(null);
  const pendingAcksRef = useRef<Map<number, { kind: "press" | "release"; action: PerformanceActionLike; loopT0: number | null }>>(new Map());
  const takeEventsRef = useRef<PerformanceEvent[]>([]);
  const tookLiveThisLoopRef = useRef(false);
  const choirSourceRef = useRef<AudioBufferSourceNode | null>(null);

  type PerformanceActionLike = 0 | 1 | 2 | 3;

  const currentPerf: PerformanceFile = useMemo(
    () => ({
      v: PERFORMANCE_VERSION,
      score: ATLAS_SCORE_ID,
      body: perfBody,
      events,
    }),
    [perfBody, events],
  );

  const serializedJson = useMemo(() => serializePerformance(currentPerf), [currentPerf]);
  const jsonBytes = useMemo(() => new TextEncoder().encode(serializedJson).length, [serializedJson]);
  const spans = useMemo(() => eventsToSpans(events), [events]);

  useEffect(() => {
    saveStoredPerformance(currentPerf);
  }, [currentPerf]);

  const stopChoirAudio = () => {
    const src = choirSourceRef.current;
    if (src) {
      choirSourceRef.current = null;
      try {
        src.stop();
      } catch {
        // already stopped
      }
      src.disconnect();
    }
    setChoirPlaying(false);
  };

  const releaseHeldLive = (recordRelease = true) => {
    pendingKeyRef.current = null;
    const held = heldRef.current;
    if (!held) return;
    heldRef.current = null;
    setActiveAction(null);
    const ack = engine.release(held.tag, recordRelease);
    if (recordRelease && ack > 0) {
      pendingAcksRef.current.set(ack, { kind: "release", action: 0, loopT0: loopT0Ref.current });
    }
  };

  const stopLoop = () => {
    startSeqRef.current++;
    loopingRef.current = false;
    setLooping(false);
    if (loopTimerRef.current !== null) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    releaseHeldLive(false);
    pendingAcksRef.current.clear();
    loopPlanIdRef.current = null;
    loopT0Ref.current = null;
    engine.stopSpeech();
    setPlayheadSec(0);
  };

  const commitRecordedTake = () => {
    if (!tookLiveThisLoopRef.current) return;
    tookLiveThisLoopRef.current = false;
    const raw = takeEventsRef.current.slice();
    takeEventsRef.current = [];
    if (!raw.length) return;
    raw.sort((a, b) => a[0] - b[0]);
    const clean = canonicalizeEvents(raw);
    eventsRef.current = clean;
    setEvents(clean);
  };

  const scheduleNextLoop = (overrideBody?: PerformanceBody, overrideEvents?: PerformanceEvent[]) => {
    if (!loopingRef.current) return;
    if (loopTimerRef.current !== null) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    commitRecordedTake();
    const b = overrideBody ?? perfBodyRef.current;
    const evs = overrideEvents ?? eventsRef.current;
    const plan = buildAtlasPlan({ part: "lead", body: b, events: evs });
    loopT0Ref.current = null;
    const id = engine.schedule(plan, true);
    loopPlanIdRef.current = id;
    loopTimerRef.current = setTimeout(() => {
      if (loopingRef.current) scheduleNextLoop();
    }, PERFORMANCE_LOOP_SECONDS * 1000);
  };

  const startLoop = async (overrideBody?: PerformanceBody, overrideEvents?: PerformanceEvent[]) => {
    const seq = ++startSeqRef.current;
    stopChoirAudio();
    stopSinging();
    setErrorMsg(null);
    setStatusMsg(null);
    await start();
    if (seq !== startSeqRef.current || !useStore.getState().started) return;
    const b = overrideBody ?? perfBodyRef.current;
    const targetMix = bodyMixForPerformance(b);
    if (Math.abs(useStore.getState().body.female - targetMix.female) > 0.01 || useStore.getState().body.child > 0.01) {
      setBody(targetMix);
    }
    loopingRef.current = true;
    setLooping(true);
    tookLiveThisLoopRef.current = false;
    takeEventsRef.current = [];
    scheduleNextLoop(b, overrideEvents);
  };

  const toggleLoop = () => {
    if (looping) stopLoop();
    else void startLoop();
  };

  const pressAction = (action: ActivePerformanceAction) => {
    if (heldRef.current?.action === action) return;
    stopChoirAudio();
    if (!loopingRef.current) {
      // Auto-start the loop if user presses M/O/X directly so the first touch always plays
      pendingKeyRef.current = action;
      void startLoop().then(() => {
        if (!loopingRef.current || pendingKeyRef.current !== action) return;
        pendingKeyRef.current = null;
        pressActionLive(action);
      });
      return;
    }
    pressActionLive(action);
  };

  const pressActionLive = (action: ActivePerformanceAction) => {
    if (heldRef.current) {
      releaseHeldLive(true);
    }
    const tag = PERFORMANCE_TAG_BASE + ++tagSeqRef.current;
    heldRef.current = { action, tag };
    setActiveAction(action);
    const ack = engine.scheduleGestures([buildLiveActionGesture(action, tag)], 0.004, true);
    if (ack > 0) {
      pendingAcksRef.current.set(ack, { kind: "press", action, loopT0: loopT0Ref.current });
    }
  };

  const releaseAction = (action?: ActivePerformanceAction) => {
    if (pendingKeyRef.current === action) pendingKeyRef.current = null;
    if (!heldRef.current) return;
    if (action !== undefined && heldRef.current.action !== action) return;
    releaseHeldLive(true);
  };

  // Subscribe to audio-thread Planned & GestureAck timestamps
  useEffect(() => {
    const offPlanned = engine.onPlanned((m) => {
      if (m.id === loopPlanIdRef.current) {
        loopT0Ref.current = m.t0;
      }
    });
    const offAck = engine.onGestureAck((ack) => {
      const pending = pendingAcksRef.current.get(ack.ack);
      if (!pending) return;
      pendingAcksRef.current.delete(ack.ack);
      const t0 = pending.loopT0 ?? loopT0Ref.current;
      if (t0 === null) return;
      const relSec = ack.clock - t0;
      // A first touch can arrive during the 30 ms lead-in to the phrase.
      if (relSec < -0.031 || relSec > PERFORMANCE_LOOP_SECONDS + 0.1) return;
      const tick = Math.min(PERFORMANCE_TICKS, Math.max(0, secToTick(relSec)));
      if (!tookLiveThisLoopRef.current) {
        tookLiveThisLoopRef.current = true;
        takeEventsRef.current = [];
      }
      takeEventsRef.current.push([tick, pending.action]);
      // Reflect live recording immediately on release so user sees the gesture bar appear right away
      if (ack.kind === "release") {
        const sorted = takeEventsRef.current.slice().sort((a, b) => a[0] - b[0]);
        const clean = canonicalizeEvents(sorted);
        eventsRef.current = clean;
        setEvents(clean);
      }
    });
    return () => {
      offPlanned();
      offAck();
    };
  }, []);

  // Keyboard M / O / X hold + window blur / visibility safety release
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      const act = ACTION_FROM_KEY[e.key];
      if (!act) return;
      // The ordinary piano owns O (note) and X (octave) outside this loop.
      if (act !== 1 && !loopingRef.current && !el?.closest?.(".playable-card")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      pressAction(act);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const act = ACTION_FROM_KEY[e.key];
      if (!act) return;
      releaseAction(act);
    };
    const onBlur = () => releaseHeldLive(true);
    const onVis = () => {
      if (document.hidden) releaseHeldLive(true);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clean up on unmount / mode switch
  useEffect(
    () => () => {
      stopLoop();
      stopChoirAudio();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Live playhead & real lip/velum telemetry polling (~30 fps)
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (nowMs: number) => {
      if (nowMs - last >= 33) {
        last = nowMs;
        const clk = engine.voiceClock();
        const t0 = loopT0Ref.current;
        if (loopingRef.current && clk !== null && t0 !== null) {
          setPlayheadSec(Math.max(0, Math.min(PERFORMANCE_LOOP_SECONDS, clk - t0)));
        }
        const tele = engine.latest?.t;
        if (tele) {
          setLiveMouth({
            lipAp: tele.artic[LIP_AP_IDX] ?? 0,
            velumPort: tele.velumPort ?? 0,
          });
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const switchVoice = (next: PerformanceBody) => {
    if (next === perfBody) return;
    setPerfBody(next);
    perfBodyRef.current = next;
    setBody(bodyMixForPerformance(next));
    if (loopingRef.current) {
      scheduleNextLoop(next, eventsRef.current);
    }
  };

  const clearEvents = () => {
    tookLiveThisLoopRef.current = false;
    takeEventsRef.current = [];
    eventsRef.current = [];
    setEvents([]);
    setErrorMsg(null);
    setStatusMsg(null);
    if (loopingRef.current) {
      scheduleNextLoop(perfBodyRef.current, []);
    }
  };

  const loadSample = () => {
    setPerfBody(ATLAS_HUM_SAMPLE.body);
    perfBodyRef.current = ATLAS_HUM_SAMPLE.body;
    eventsRef.current = ATLAS_HUM_SAMPLE.events;
    setEvents(ATLAS_HUM_SAMPLE.events);
    setBody(bodyMixForPerformance(ATLAS_HUM_SAMPLE.body));
    setErrorMsg(null);
    setStatusMsg(t.sampleLoaded);
    void startLoop(ATLAS_HUM_SAMPLE.body, ATLAS_HUM_SAMPLE.events);
  };

  const downloadJson = () => {
    const blob = new Blob([serializedJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Atlas-Hum.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyShareLink = async () => {
    try {
      const token = encodePerformanceHash(currentPerf);
      const url = new URL(window.location.href);
      url.searchParams.set("mode", "sing");
      url.hash = `g=${token}`;
      const href = url.toString();
      window.history.replaceState(null, "", `#g=${token}`);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(href);
      }
      setErrorMsg(null);
      setStatusMsg(t.linkCopied);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const showcaseIssueUrl = useMemo(() => {
    const u = new URL("https://github.com/babysor/UniThroat/issues/new");
    u.searchParams.set("template", "voice_showcase.yml");
    u.searchParams.set("payload_json", serializedJson);
    return u.toString();
  }, [serializedJson]);

  const onImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = parsePerformance(txt);
      setPerfBody(parsed.body);
      perfBodyRef.current = parsed.body;
      eventsRef.current = parsed.events;
      setEvents(parsed.events);
      setBody(bodyMixForPerformance(parsed.body));
      setErrorMsg(null);
      setStatusMsg(t.importedOk(parsed.events.length));
      void startLoop(parsed.body, parsed.events);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  const playChoir = async () => {
    if (choirPlaying) {
      stopChoirAudio();
      return;
    }
    stopLoop();
    stopSinging();
    const seq = startSeqRef.current;
    setChoirBusy(true);
    setErrorMsg(null);
    try {
      await start();
      if (seq !== startSeqRef.current) return;
      const ctx = engine.ctx;
      if (!ctx) throw new Error("AudioContext unavailable");
      const rendered = renderChoirOffline(chimeraModule(), currentPerf, { sampleRate: ctx.sampleRate });
      const buf = ctx.createBuffer(2, rendered.left.length, rendered.sampleRate);
      buf.copyToChannel(new Float32Array(rendered.left), 0);
      buf.copyToChannel(new Float32Array(rendered.right), 1);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      choirSourceRef.current = src;
      setChoirPlaying(true);
      src.onended = () => {
        if (choirSourceRef.current === src) {
          choirSourceRef.current = null;
          setChoirPlaying(false);
        }
      };
      src.start();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setChoirBusy(false);
    }
  };

  const exportChoirWav = async () => {
    setChoirBusy(true);
    setErrorMsg(null);
    try {
      const rendered = renderChoirOffline(chimeraModule(), currentPerf, { sampleRate: 48_000 });
      const wavCopy = new Uint8Array(rendered.wav.byteLength);
      wavCopy.set(rendered.wav);
      const blob = new Blob([wavCopy], { type: "audio/wav" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `atlas-choir-${currentPerf.body.toLowerCase()}.wav`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMsg(t.wavExported);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setChoirBusy(false);
    }
  };

  const lipsClosed = liveMouth.lipAp <= 0.05;
  const nasalOpen = liveMouth.velumPort > 0.02;

  return (
    <div className="playable-card" aria-label={t.title}>
      <div className="playable-head">
        <div>
          <div className="playable-eyebrow">{t.eyebrow}</div>
          <div className="playable-title">“{ATLAS_LYRICS}”</div>
        </div>
        <div className="playable-voice-seg" role="group" aria-label={t.voiceLabel}>
          {(["M", "F"] as const).map((b) => (
            <button
              key={b}
              type="button"
              className={`playable-seg-btn${perfBody === b ? " on" : ""}`}
              onClick={() => switchVoice(b)}
              aria-pressed={perfBody === b}
            >
              {b === "M" ? t.voiceMale : t.voiceFemale}
            </button>
          ))}
        </div>
      </div>

      <p className="playable-hint">{t.instruction}</p>

      {/* Primary Transport: Loop Solo + 3-Voice Choir */}
      <div className="playable-transport">
        <button type="button" className={`playable-primary${looping ? " on" : ""}`} onClick={toggleLoop}>
          {looping ? t.stopLoop : t.playLoop}
        </button>
        <button type="button" className={`playable-choir-btn${choirPlaying ? " on" : ""}`} disabled={choirBusy} onClick={() => void playChoir()}>
          {choirBusy ? t.rendering : choirPlaying ? t.stopChoir : t.playChoir}
        </button>
      </div>

      {/* Hold-to-Play Keys: M (Hum), O (Round), X (Pinch Nose) */}
      <div className="playable-keys" role="group" aria-label={t.keysLabel}>
        {([
          [1, "M", t.keyM],
          [2, "O", t.keyO],
          [3, "X", t.keyX],
        ] as const).map(([code, keyCap, desc]) => (
          <button
            key={keyCap}
            type="button"
            className={`playable-key key-${keyCap.toLowerCase()}${activeAction === code ? " held" : ""}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture?.(e.pointerId);
              pressAction(code);
            }}
            onPointerUp={() => releaseAction(code)}
            onPointerCancel={() => releaseAction(code)}
            onLostPointerCapture={() => releaseAction(code)}
            aria-pressed={activeAction === code}
          >
            <span className="playable-key-cap">{keyCap}</span>
            <span className="playable-key-desc">{desc}</span>
          </button>
        ))}
      </div>

      {/* Live 3.0 s Phrase Timeline + Recorded Gesture Spans */}
      <div className="playable-timeline" aria-label="3-second gesture timeline">
        <div className="playable-words">
          <span style={{ left: "10%", width: "8.3%" }}>You</span>
          <span style={{ left: "18.3%", width: "16.7%" }}>came</span>
          <span style={{ left: "35%", width: "41.7%" }}>back.</span>
        </div>
        <div className="playable-track">
          {spans.map((s, idx) => (
            <span
              key={idx}
              className={`playable-span act-${s.action}`}
              style={{
                left: `${(s.t0 / PERFORMANCE_LOOP_SECONDS) * 100}%`,
                width: `${Math.max(1.2, ((s.t1 - s.t0) / PERFORMANCE_LOOP_SECONDS) * 100)}%`,
              }}
              title={`${s.action === 1 ? "M" : s.action === 2 ? "O" : "X"} · ${s.t0.toFixed(2)}–${s.t1.toFixed(2)}s`}
            />
          ))}
          {looping && (
            <span className="playable-cursor" style={{ left: `${(playheadSec / PERFORMANCE_LOOP_SECONDS) * 100}%` }} />
          )}
        </div>
        <div className="playable-telemetry">
          <span>
            {t.lipsLabel}: <b>{lipsClosed ? t.shut : t.open}</b> ({liveMouth.lipAp.toFixed(2)} cm)
          </span>
          <span>
            {t.nasalLabel}: <b>{nasalOpen ? t.open : t.shut}</b> ({liveMouth.velumPort.toFixed(2)} cm²)
          </span>
          <span className="playable-bytes">{jsonBytes} B</span>
        </div>
      </div>

      {/* JSON & Choir WAV Tools */}
      <div className="playable-tools">
        <button type="button" className="playable-tool" onClick={loadSample}>
          {t.loadSample}
        </button>
        <button type="button" className="playable-tool" onClick={clearEvents} disabled={events.length === 0}>
          {t.clear}
        </button>
        <button type="button" className="playable-tool" onClick={downloadJson}>
          {t.exportJson}
        </button>
        <button type="button" className="playable-tool" onClick={() => importInputRef.current?.click()}>
          {t.importJson}
        </button>
        <button type="button" className="playable-tool accent" disabled={choirBusy} onClick={() => void exportChoirWav()}>
          {t.exportWav}
        </button>
        <button type="button" className="playable-tool" onClick={() => void copyShareLink()}>
          {t.shareLink}
        </button>
        <a
          className="playable-tool"
          href={showcaseIssueUrl}
          target="_blank"
          rel="noreferrer"
          style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}
        >
          {t.shareShowcase}
        </a>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: "none" }}
          onChange={(e) => void onImportFile(e.target.files?.[0])}
        />
      </div>

      {statusMsg && (
        <div className="playable-status">
          {statusMsg}{" "}
          <a
            href="https://github.com/babysor/UniThroat"
            target="_blank"
            rel="noreferrer"
            style={{ color: "#f5b942", textDecoration: "underline", marginLeft: 6 }}
            onClick={() => trackEvent("outbound_github_click", { surface: "playable_status" })}
          >
            ★ Star on GitHub
          </a>
        </div>
      )}
      {errorMsg && (
        <div className="playable-error" role="alert">
          {errorMsg}
        </div>
      )}
    </div>
  );
}
