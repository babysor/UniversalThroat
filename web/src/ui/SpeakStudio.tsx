/**
 * UNITHROAT // UNIFIED VOCAL PHYSICS STUDIO
 * Single flagship 3-tab shell (`8 Species` | `Speak` | `Beatbox`):
 * - `8 Species`: 8 living physical airways, 15 cat & dog breeds, <=15s pet video cloning, 26-expression Ethogram, singing & live Cat x Dog duet
 * - `Speak`: Pure-Physical Route A human speech studio (64 kHz FDTD · 0 B, Maya–Reid cards, 3s on-device voice cloning, Pitch & Phoneme PlanEditor, Voice X-Ray, and 78-D Physical Anatomy Lab)
 * - `Beatbox`: Pure-FDTD vocal percussion studio, live pads & step sequencer
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import "./speakStudio.css";
import { useStore } from "./store.ts";
import { engine } from "../audio/AudioEngine.ts";
import { canRecord, formatFileSize, formatRecordDuration, recordingFileBase, StageRecorder } from "../song/record.ts";
import { AnatomyView } from "./components/AnatomyView.tsx";
import { TubeView } from "./components/TubeView.tsx";
import { Stroboscope } from "./components/Stroboscope.tsx";
import { CreatureTubes } from "./components/CreatureTubes.tsx";
import type { InfoFn, SlotsFn } from "./components/AnatomyView.tsx";
import { V } from "./colors.ts";
import { spokenDefaultsFor, useSpeech } from "./speech.ts";
import { BEAT_PRESETS, BEAT_SOUNDS, CREATURES, creatureById, type CreatureDef } from "../wasm/engine.ts";
import { orderedCreatures } from "./creatureVisuals.ts";
import { useLiveCreature } from "./creatureLive.ts";
import { CreatureCloneStudio } from "./components/CreatureCloneStudio.tsx";
import { CreatureDuetStudio } from "./components/CreatureDuetStudio.tsx";
import { CreatureEthogramPad } from "./components/CreatureEthogramPad.tsx";
import { CreatureSingStudio } from "./components/CreatureSingStudio.tsx";
import { trackEvent } from "./analytics.ts";
import { WOLF_DEFAULT_BARK_KEYS, WOLF_DEFAULT_BARK_PITCH_REF, breedById, breedsForSpecies, matchClosestBreed } from "./creatureBreeds.ts";
import { setUiLang, uiText, useUiLang, type UiLang } from "./i18n.ts";

const RouteAStudio = lazy(() => import("../utClean/StudioApp.tsx").then((m) => ({ default: m.StudioApp })));
const AnatomyView3D = lazy(() => import("./components/AnatomyView3D.tsx").then((m) => ({ default: m.AnatomyView3D })));
const CreatureView3D = lazy(() => import("./components/CreatureView3D.tsx").then((m) => ({ default: m.CreatureView3D })));
const CreatureView = lazy(() => import("./components/CreatureView.tsx").then((m) => ({ default: m.CreatureView })));

function useLiveBeatStep(active: boolean): number {
  const [step, setStep] = useState(-1);
  useEffect(() => {
    if (!active) {
      setStep(-1);
      return;
    }
    let raf = 0;
    const loop = () => {
      const s = engine.latest?.beatStep ?? -1;
      setStep((prev) => (prev === s ? prev : s));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return step;
}

const studioBeatSlots: SlotsFn = (_m, a, f) => [
  { label: "Jaw", value: a.jaw.toFixed(1), unit: "cm", color: V.red },
  { label: "Lips", value: a.lipAp < 0.05 ? "Sealed" : a.lipWidth < 0.55 ? "Round" : "Open", color: V.pink },
  { label: "Larynx", value: `${a.larynx >= 0 ? "+" : ""}${a.larynx.toFixed(1)}`, unit: "cm", color: V.green },
  { label: "Soft palate", value: f.velumPort > 0.02 ? "Open" : "Shut", color: V.white },
];
const studioBeatInfo: InfoFn = () => [];

function formatCreatureParam(v: number, p: CreatureDef["params"][number]): string {
  const digits = p.digits ?? (p.max - p.min <= 2 ? 2 : v < 100 && p.log ? 1 : 0);
  const unit = p.unit ? ` ${p.unit}` : "";
  return `${v.toFixed(digits)}${unit}`;
}

interface VarSliderProps {
  label: string;
  title: string;
  value: number;
  defaultVal: number;
  min: number;
  max: number;
  step: number;
  display: string;
  resetHint: string;
  onChange: (v: number) => void;
}

function VarSlider({ label, title, value, defaultVal, min, max, step, display, resetHint, onChange }: VarSliderProps) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  const defPct = Math.max(0, Math.min(100, ((defaultVal - min) / (max - min)) * 100));
  const modified = Math.abs(value - defaultVal) > step * 1.5;
  return (
    <label
      className={`st-var${modified ? " modified" : ""}`}
      title={`${title} (${resetHint})`}
      onDoubleClick={() => onChange(defaultVal)}
    >
      <span className="st-var-name">{label}</span>
      <span className="st-var-track">
        <span className="st-var-notch" style={{ left: `${defPct}%` }} />
        <input
          className="st-slider"
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          style={{ "--pct": `${pct}%` } as React.CSSProperties}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </span>
      <span className="st-var-val">{display}</span>
    </label>
  );
}

const CREATURE_SPECIES_LABELS: Record<UiLang, Record<string, string>> = {
  zh: {
    cat: "家猫",
    wolf: "灰狼",
    songbird: "鸣禽",
    frog: "牛蛙",
    seal: "海豹",
    elephant: "大象",
    elk: "马鹿",
    alligator: "短吻鳄",
  },
  en: {},
  ja: {
    cat: "猫",
    wolf: "オオカミ",
    songbird: "鳴禽",
    frog: "ウシガエル",
    seal: "アザラシ",
    elephant: "ゾウ",
    elk: "ワピチ",
    alligator: "ワニ",
  },
};

const CREATURE_CALL_LABELS: Record<UiLang, Record<string, string>> = {
  zh: {
    meow: "喵叫",
    purr: "呼噜",
    chirp: "颤音打招呼",
    hiss: "哈气",
    bark: "汪汪",
    howl: "狼嚎",
    growl: "低吼",
    whine: "呜咽",
    dawn: "晨鸣",
    trill: "金丝雀颤音",
    chirps: "叽喳连鸣",
    buzz: "蜂鸣双声",
    croak: "呱鸣",
    zap: "脉冲鸣",
    trumpet: "象鸣",
    bugle: "鹿鸣",
    bellow: "低频咆哮",
  },
  en: {},
  ja: {
    meow: "鳴き声",
    purr: "ゴロゴロ",
    chirp: "挨拶トリル",
    hiss: "威嚇シャー",
    bark: "ワンワン",
    howl: "遠吠え",
    growl: "うなり",
    whine: "クーン",
    dawn: "朝のさえずり",
    trill: "トリル",
    chirps: "連続チープ",
    buzz: "二声バズ",
    croak: "鳴き声",
    zap: "パルス音",
    trumpet: "パオーン",
    bugle: "雄叫び",
    bellow: "低周波咆哮",
  },
};

const CREATURE_PARAM_LABELS: Record<UiLang, Record<string, string>> = {
  zh: {
    pitch: "音高 Pitch",
    vowel: "元音 Vowel",
    mouth: "张嘴 Mouth",
    purr: "呼噜强度",
    purrRate: "呼噜频率",
    hiss: "哈气气流",
    nasal: "鼻音共鸣",
    pressure: "肺压",
    tongue: "舌位",
    rough: "粗糙度",
    gape: "喙开度",
    drive: "张力",
    voices: "左右鸣管混合",
    interval: "双声部音程",
  },
  en: {},
  ja: {
    pitch: "音高 Pitch",
    vowel: "母音 Vowel",
    mouth: "口開き",
    purr: "ゴロゴロ強度",
    purrRate: "ゴロゴロ周期",
    hiss: "威嚇気流",
    nasal: "鼻音共鳴",
    pressure: "肺圧",
    tongue: "舌位置",
    rough: "粗さ",
    gape: "くちばし開き",
    drive: "張力",
    voices: "左右鳴管バランス",
    interval: "二声インターバル",
  },
};

type BestiaryTab = "express" | "music" | "clone" | "physics";

function readInitialBestiaryTab(): BestiaryTab {
  if (typeof window === "undefined") return "express";
  const sp = new URLSearchParams(window.location.search);
  const explicit = sp.get("tab")?.toLowerCase();
  if (explicit === "express" || explicit === "music" || explicit === "clone" || explicit === "physics") {
    return explicit;
  }
  if (sp.has("song") || sp.has("melody") || sp.has("arrange") || sp.has("duet")) return "music";
  if (sp.has("clone")) return "clone";
  return "express";
}

function readInitialSpeakMimic(): boolean {
  if (typeof window === "undefined") return false;
  const sp = new URLSearchParams(window.location.search);
  return sp.get("sub") === "mimic" || sp.get("mimic") === "1";
}

export function SpeakStudio() {
  const volume = useStore((s) => s.volume);
  const setVolume = useStore((s) => s.setVolume);
  const body = useStore((s) => s.body);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const creature = useStore((s) => s.creature);
  const cparams = useStore((s) => s.cparams);
  const creatureBodies = useStore((s) => s.creatureBodies);
  const hold = useStore((s) => s.hold);
  const setCreature = useStore((s) => s.setCreature);
  const setCreatureBody = useStore((s) => s.setCreatureBody);
  const setCParam = useStore((s) => s.setCParam);
  const playCall = useStore((s) => s.playCall);
  const playCustomCall = useStore((s) => s.playCustomCall);
  const toggleBreath = useStore((s) => s.toggleBreath);
  const beat = useStore((s) => s.beat);
  const mic = useStore((s) => s.mic);
  const setBeatPlaying = useStore((s) => s.setBeatPlaying);
  const loadBeatPreset = useStore((s) => s.loadBeatPreset);
  const beatHit = useStore((s) => s.beatHit);
  const toggleBeatStep = useStore((s) => s.toggleBeatStep);
  const setBeatTempo = useStore((s) => s.setBeatTempo);
  const setMic = useStore((s) => s.setMic);
  const start = useStore((s) => s.start);

  const isBestiary = mode === "bestiary";
  const isBeatbox = mode === "beatbox";
  const isSpeak = mode === "speak";

  const activeCreature = creatureById(creature);
  const liveCreature = useLiveCreature(isBestiary ? creature : "");
  const creatureSounding = isBestiary && Boolean(liveCreature?.call || (liveCreature && liveCreature.gate > 0.05));
  const beatStepNow = useLiveBeatStep(isBeatbox);
  const [bestiaryTab, setBestiaryTab] = useState<BestiaryTab>(readInitialBestiaryTab);
  const [initialMimic] = useState<boolean>(readInitialSpeakMimic);
  const [speakLabOpen, setSpeakLabOpen] = useState(false);
  const [speakHasEdits, setSpeakHasEdits] = useState(false);

  const uiLang = useUiLang();
  const t = uiText(uiLang);

  useEffect(() => {
    trackEvent("studio_mode_switch", { mode });
    if (mode !== "speak") setSpeakLabOpen(false);
    else closeLab();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const [litPad, setLitPad] = useState<string | null>(null);
  const litPadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { tuning, setTuning, resetTuning } = useSpeech();

  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [viewPinned, setViewPinned] = useState(false);
  const viewPinnedRef = useRef(false);
  viewPinnedRef.current = viewPinned;
  const viewHoverRef = useRef(false);
  const viewCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewMenuRef = useRef<HTMLDivElement>(null);
  const stageViewportRef = useRef<HTMLDivElement>(null);
  const recSupported = useMemo(() => canRecord(), []);
  const [recState, setRecState] = useState<"idle" | "starting" | "recording" | "saving">("idle");
  const [recMs, setRecMs] = useState(0);
  const [recClip, setRecClip] = useState<{ file: File; url: string; durationMs: number; ext: "mp4" | "webm" } | null>(null);
  const [recPreviewOpen, setRecPreviewOpen] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const recorderRef = useRef<StageRecorder | null>(null);
  const recStartAtRef = useRef(0);

  const cancelViewClose = () => {
    if (viewCloseTimerRef.current !== null) {
      clearTimeout(viewCloseTimerRef.current);
      viewCloseTimerRef.current = null;
    }
  };

  const openViewHover = (e: React.PointerEvent) => {
    if (e.pointerType === "touch") return;
    cancelViewClose();
    viewHoverRef.current = true;
    setViewMenuOpen(true);
  };

  const scheduleViewClose = (e?: React.PointerEvent) => {
    if (e && e.pointerType === "touch") return;
    viewHoverRef.current = false;
    if (viewPinnedRef.current) return;
    cancelViewClose();
    viewCloseTimerRef.current = setTimeout(() => {
      viewCloseTimerRef.current = null;
      if (!viewHoverRef.current && !viewPinnedRef.current) {
        setViewMenuOpen(false);
      }
    }, 220);
  };

  const closeView = () => {
    cancelViewClose();
    viewHoverRef.current = false;
    setViewPinned(false);
    setViewMenuOpen(false);
  };

  const toggleViewPin = () => {
    cancelViewClose();
    if (viewPinned) {
      closeView();
    } else {
      setViewPinned(true);
      setViewMenuOpen(true);
    }
  };

  const [labOpen, setLabOpen] = useState(false);
  const [labPinned, setLabPinned] = useState(false);
  const labPinnedRef = useRef(false);
  labPinnedRef.current = labPinned;
  const labHoverRef = useRef(false);
  const labDraggingRef = useRef(false);
  const labCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const labTriggerRef = useRef<HTMLButtonElement>(null);
  const labDrawerRef = useRef<HTMLElement>(null);
  const [labTab, setLabTab] = useState<"physics" | "monitor">("monitor");

  const cancelLabClose = () => {
    if (labCloseTimerRef.current !== null) {
      clearTimeout(labCloseTimerRef.current);
      labCloseTimerRef.current = null;
    }
  };

  const openLabHover = (e: React.PointerEvent) => {
    if (e.pointerType === "touch") return;
    cancelLabClose();
    labHoverRef.current = true;
    setLabOpen(true);
  };

  const scheduleLabClose = (e?: React.PointerEvent) => {
    if (e && e.pointerType === "touch") return;
    labHoverRef.current = false;
    if (labPinnedRef.current || labDraggingRef.current) return;
    cancelLabClose();
    labCloseTimerRef.current = setTimeout(() => {
      labCloseTimerRef.current = null;
      if (!labHoverRef.current && !labPinnedRef.current && !labDraggingRef.current) {
        setLabOpen(false);
      }
    }, 260);
  };

  const closeLab = () => {
    cancelLabClose();
    labHoverRef.current = false;
    labDraggingRef.current = false;
    setLabPinned(false);
    setLabOpen(false);
  };

  const toggleLabPin = () => {
    cancelLabClose();
    if (labPinned) {
      closeLab();
    } else {
      setLabPinned(true);
      setLabOpen(true);
    }
  };

  useEffect(
    () => () => {
      cancelLabClose();
      cancelViewClose();
      if (litPadTimerRef.current !== null) clearTimeout(litPadTimerRef.current);
    },
    [],
  );

  const triggerBeatPad = (id: string) => {
    beatHit(id);
    setLitPad(id);
    if (litPadTimerRef.current !== null) clearTimeout(litPadTimerRef.current);
    litPadTimerRef.current = setTimeout(() => setLitPad(null), 160);
  };
  const triggerBeatPadRef = useRef(triggerBeatPad);
  triggerBeatPadRef.current = triggerBeatPad;

  useEffect(() => {
    if (!isBeatbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      const idx = "1234567890".indexOf(e.key);
      if (idx >= 0 && idx < BEAT_SOUNDS.length) {
        triggerBeatPadRef.current(BEAT_SOUNDS[idx].id);
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isBeatbox]);

  const getStageCanvases = (): HTMLCanvasElement[] => {
    const vp = stageViewportRef.current;
    if (!vp) return [];
    const list: HTMLCanvasElement[] = [];
    const primary = vp.querySelector<HTMLCanvasElement>(".anatomy canvas, canvas.creature-canvas");
    if (primary) list.push(primary);
    return list;
  };

  const stopRecording = async (notice?: string) => {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    setRecState("saving");
    const durationMs = Math.max(0, performance.now() - recStartAtRef.current);
    try {
      const file = await rec.stop(recordingFileBase());
      const url = URL.createObjectURL(file);
      setRecClip({ file, url, durationMs, ext: rec.ext });
      setRecPreviewOpen(false);
      setRecError(notice ?? null);
    } catch (err) {
      setRecError(uiText().recError(err instanceof Error ? err.message : String(err)));
    } finally {
      setRecState("idle");
    }
  };

  const startRecording = async () => {
    if (recState !== "idle") return;
    setRecError(null);
    setRecPreviewOpen(false);
    setRecClip(null);
    setRecState("starting");
    try {
      await start();
      await engine.start();
      if (!useStore.getState().started) {
        setRecError(uiText().recNoAudio);
        setRecState("idle");
        return;
      }
      const audio = engine.recordStream();
      if (!audio) {
        setRecError(uiText().recNoAudio);
        setRecState("idle");
        return;
      }
      if (!getStageCanvases().length) {
        setRecError(uiText().recNoCanvas);
        setRecState("idle");
        return;
      }
      const rec = new StageRecorder(getStageCanvases, audio, {
        onUnexpectedStop: () => {
          if (recorderRef.current === rec) {
            recorderRef.current = null;
            setRecState("idle");
            setRecError(uiText().recError("recorder stopped"));
          }
        },
      });
      recorderRef.current = rec;
      recStartAtRef.current = performance.now();
      setRecMs(0);
      setRecState("recording");
    } catch (err) {
      setRecError(uiText().recError(err instanceof Error ? err.message : String(err)));
      setRecState("idle");
    }
  };

  useEffect(() => {
    if (recState !== "recording") return;
    const id = setInterval(() => {
      setRecMs(Math.max(0, performance.now() - recStartAtRef.current));
    }, 200);
    return () => clearInterval(id);
  }, [recState]);

  useEffect(
    () =>
      engine.onRebuilt(() => {
        if (recorderRef.current) void stopRecording(uiText().recRebuiltNotice);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => () => void (recClip && URL.revokeObjectURL(recClip.url)), [recClip]);

  useEffect(
    () => () => {
      recorderRef.current?.cancel();
      recorderRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!recPreviewOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRecPreviewOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [recPreviewOpen]);

  // Close floating View popover or Chimera Lab panel on outside click / Escape
  useEffect(() => {
    if (!viewMenuOpen && !labOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (viewMenuOpen && viewMenuRef.current && !viewMenuRef.current.contains(target)) {
        closeView();
      }
      if (
        labOpen &&
        labPinnedRef.current &&
        labDrawerRef.current &&
        !labDrawerRef.current.contains(target) &&
        labTriggerRef.current &&
        !labTriggerRef.current.contains(target)
      ) {
        closeLab();
      }
    };
    const onPointerUp = () => {
      if (!labDraggingRef.current) return;
      labDraggingRef.current = false;
      if (!labHoverRef.current && !labPinnedRef.current) {
        scheduleLabClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (viewMenuOpen) closeView();
        else if (labOpen) closeLab();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMenuOpen, labOpen]);

  const baseTuning = useMemo(() => spokenDefaultsFor(body), [body]);
  const hasPhysicsEdits = useMemo(() => {
    if (isBestiary) return false;
    return (
      Math.abs(tuning.chinkScale - baseTuning.chinkScale) > 0.02 ||
      Math.abs(tuning.oqOffset - baseTuning.oqOffset) > 0.015 ||
      Math.abs(tuning.articZeta - baseTuning.articZeta) > 0.02 ||
      Math.abs(tuning.lipRad - baseTuning.lipRad) > 0.03 ||
      Math.abs(tuning.wallDamping - baseTuning.wallDamping) > 0.03 ||
      Math.abs(tuning.turbScale - baseTuning.turbScale) > 0.03 ||
      tuning.nasalOpen < 0.5
    );
  }, [isBestiary, tuning, baseTuning]);

  const extraOverlayCount = isBestiary
    ? (view.calipers ? 1 : 0)
    : (view.partsMap ? 1 : 0) + (view.calipers ? 1 : 0) + (view.handles ? 1 : 0);
  const routeAEmbedded = useMemo(
    () => ({
      labOpen: speakLabOpen,
      onLabOpenChange: setSpeakLabOpen,
      onHasEditsChange: setSpeakHasEdits,
      initialMimic,
    }),
    [speakLabOpen, initialMimic],
  );
  const Face = view.threeD ? AnatomyView3D : AnatomyView;

  const isDogMode = creature === "wolf" && Boolean(creatureBodies.wolf);
  const activeDogBreed = isDogMode && creatureBodies.wolf ? matchClosestBreed("wolf", creatureBodies.wolf)?.breed : undefined;
  const activeSpeciesBreeds = isDogMode
    ? breedsForSpecies("wolf")
    : creature === "cat" || creature === "songbird"
      ? breedsForSpecies(creature)
      : [];
  const activeSpeciesBreed = isDogMode
    ? activeDogBreed
    : creature === "cat"
      ? (creatureBodies.cat ? matchClosestBreed("cat", creatureBodies.cat)?.breed : breedById("cat_tabby"))
      : creature === "songbird"
        ? (creatureBodies.songbird ? matchClosestBreed("songbird", creatureBodies.songbird)?.breed : breedById("bird_thrush"))
        : undefined;
  const dogLabel: Record<UiLang, string> = { zh: "狗", en: "Dog", ja: "犬" };
  const dogBlurb: Record<UiLang, string> = {
    zh: "家犬声道与 8 大主流犬种：从吉娃娃清脆短吠到藏獒浑厚胸腔吠叫，支持汪汪弹唱与录音克隆。",
    en: "Domestic dog airway & 8 mainstream breeds — from crisp Chihuahua yaps to deep Tibetan Mastiff barks, pitched-bark singing & cloning.",
    ja: "家庭犬の声道と主要 8 犬種：チワワの高音からチベタン・マスティフの低音吠え、ワンワン歌唱・音声クローン対応。",
  };

  const playBreedShowcase = (breed: ReturnType<typeof breedById>) => {
    if (breed?.showcaseKeys?.length) {
      playCustomCall({
        id: `breed:${breed.id}`,
        keys: breed.showcaseKeys,
        pitchRef: breed.showcasePitchRef,
      });
    } else if (breed?.showcaseCall) {
      playCall(breed.showcaseCall);
    }
  };

  const playActiveDogBark = (breedOverride = activeDogBreed) => {
    if (breedOverride?.showcaseKeys?.length) {
      playCustomCall({
        id: `bark:${breedOverride.id}`,
        keys: breedOverride.showcaseKeys,
        pitchRef: breedOverride.showcasePitchRef,
      });
    } else if (breedOverride?.showcaseCall) {
      playCall(breedOverride.showcaseCall);
    } else {
      playCustomCall({
        id: "bark:default",
        keys: WOLF_DEFAULT_BARK_KEYS,
        pitchRef: WOLF_DEFAULT_BARK_PITCH_REF,
      });
    }
  };

  const selectSpeciesBreed = (breedId: string) => {
    const chosen = breedById(breedId);
    if (!chosen) return;
    trackEvent("pet_breed_select", { species_id: chosen.speciesId, breed_id: chosen.id });
    setCreatureBody(
      {
        ...chosen.body,
        eqGainsDb: [...chosen.body.eqGainsDb] as [number, number, number, number, number, number],
      },
      chosen.speciesId,
    );
    if (creature !== chosen.speciesId) setCreature(chosen.speciesId);
    if (chosen.speciesId === "wolf") {
      playActiveDogBark(chosen);
    } else {
      playBreedShowcase(chosen);
    }
  };

  const selectDogEntry = (breedId?: string) => {
    const isSingingNow = engine.latestCreature?.t.call === "__song__";
    const existingBody = creatureBodies.wolf;
    const hasClonedDog = Boolean(existingBody?.refEmb && existingBody.refEmb.length > 0);
    const chosen =
      (breedId ? breedById(breedId) : undefined) ??
      (existingBody ? matchClosestBreed("wolf", existingBody)?.breed : undefined) ??
      breedById("dog_golden");
    trackEvent("pet_species_select", { species_id: "wolf", dog_mode: true });
    if (chosen && (breedId || !hasClonedDog)) {
      setCreatureBody(
        {
          ...chosen.body,
          eqGainsDb: [...chosen.body.eqGainsDb] as [number, number, number, number, number, number],
        },
        "wolf",
      );
    }
    setCreature("wolf");
    if (!isSingingNow) playActiveDogBark(chosen);
  };

  const selectWolfEntry = () => {
    const isSingingNow = engine.latestCreature?.t.call === "__song__";
    trackEvent("pet_species_select", { species_id: "wolf", dog_mode: false });
    setCreatureBody(null, "wolf");
    setCreature("wolf");
    if (!isSingingNow) playCall("howl");
  };

  const selectTopMode = (next: "bestiary" | "speak" | "beatbox") => {
    if (recorderRef.current && next !== mode) {
      void stopRecording();
    }
    setMode(next);
  };

  return (
    <div className={`studio style-realistic${isBestiary ? " is-bestiary" : ""}${isSpeak ? " is-speak" : ""}`}>
      {/* ---- Single Unified Top Bar across ALL 3 Tabs (8 Species | Speak | Beatbox) ---- */}
      <header className="st-bar">
        <div className="st-brand">
          <span className="st-title">
            <span>Uni</span>
            <span className="st-title-accent">Throat</span>
          </span>
          <span className="st-brand-sub">{isSpeak ? t.speakBrandSub : t.brandLead}</span>
        </div>

        <nav className="st-mode-tabs" role="tablist" aria-label="Studio Mode">
          <button
            type="button"
            role="tab"
            aria-selected={isBestiary}
            className={`st-mode-tab${isBestiary ? " on" : ""}`}
            onClick={() => selectTopMode("bestiary")}
          >
            {t.modeSpeciesShort}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isSpeak}
            className={`st-mode-tab${isSpeak ? " on" : ""}`}
            onClick={() => selectTopMode("speak")}
          >
            {t.modeSpeakShort}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isBeatbox}
            className={`st-mode-tab${isBeatbox ? " on" : ""}`}
            onClick={() => selectTopMode("beatbox")}
          >
            {t.modeBeatboxShort}
          </button>
        </nav>

        <div className="st-right-bar">
          <label className="st-vol" title={t.volumeFull}>
            <svg className="st-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
              <path
                fill="currentColor"
                d="M7.5 3.2L4.3 5.8H2v4.4h2.3l3.2 2.6V3.2zm2.6 2.1a3.7 3.7 0 010 5.4l-.9-.9a2.4 2.4 0 000-3.6l.9-.9zm2-2a6.4 6.4 0 010 9.4l-.9-.9a5.1 5.1 0 000-7.6l.9-.9z"
              />
            </svg>
            <input
              className="st-slider"
              type="range"
              aria-label={t.volumeFull}
              min={0}
              max={1}
              step={0.01}
              value={volume}
              style={{ "--pct": `${volume * 100}%` } as React.CSSProperties}
              onChange={(e) => setVolume(Number(e.target.value))}
            />
          </label>

          {isSpeak ? (
            <button
              type="button"
              className={`st-ghost-btn${speakLabOpen ? " on" : ""}`}
              aria-expanded={speakLabOpen}
              aria-label="Anatomy Lab 78"
              onClick={() => setSpeakLabOpen((v) => !v)}
            >
              <svg className="st-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M2 4h6.2a2 2 0 013.6 0H14v1.4h-2.2a2 2 0 01-3.6 0H2V4zm0 6.6h2.2a2 2 0 013.6 0H14V12H7.8a2 2 0 01-3.6 0H2v-1.4z"
                />
              </svg>
              <span>{uiLang === "zh" ? "解剖实验室" : uiLang === "ja" ? "解剖ラボ" : "Anatomy Lab"}</span>
              <span className="st-pill-num">78</span>
              {speakHasEdits && <span className="st-badge-dot" aria-hidden="true" />}
            </button>
          ) : (
            <button
              ref={labTriggerRef}
              type="button"
              className={`st-ghost-btn${labOpen ? " on" : ""}${labPinned ? " pinned" : ""}`}
              onPointerEnter={openLabHover}
              onPointerLeave={scheduleLabClose}
              onClick={toggleLabPin}
              aria-expanded={labOpen}
            >
              <svg className="st-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M2 4h6.2a2 2 0 013.6 0H14v1.4h-2.2a2 2 0 01-3.6 0H2V4zm0 6.6h2.2a2 2 0 013.6 0H14V12H7.8a2 2 0 01-3.6 0H2v-1.4z"
                />
              </svg>
              <span>{t.labBtn}</span>
              {hasPhysicsEdits && <span className="st-badge-dot" aria-hidden="true" />}
            </button>
          )}

          <div className="st-lang-switch" role="group" aria-label={t.langToggleTitle} title={t.langToggleTitle}>
            {(["zh", "en", "ja"] as UiLang[]).map((code) => (
              <button
                key={code}
                type="button"
                className={`st-lang-btn${uiLang === code ? " on" : ""}`}
                onClick={() => setUiLang(code)}
              >
                {code === "zh" ? "中文" : code === "en" ? "EN" : "日本語"}
              </button>
            ))}
          </div>

          <a
            className="st-ghost-btn st-star-btn"
            href="https://github.com/babysor/UniThroat"
            target="_blank"
            rel="noreferrer"
            aria-label="Star UniThroat on GitHub"
            title="Star babysor/UniThroat on GitHub (MIT Open Source)"
            style={{ textDecoration: "none" }}
            onClick={() => trackEvent("outbound_github_click", { surface: "header_star", mode })}
          >
            <svg className="st-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" style={{ color: "#f5b942" }}>
              <path
                fill="currentColor"
                d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.75.75 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"
              />
            </svg>
            <span>{uiLang === "zh" ? "点 Star" : uiLang === "ja" ? "Star" : "Star on GitHub"}</span>
          </a>
        </div>
      </header>

      {/* ---- Tab 2: Unified Speak (Pure-Physical Route A Studio, lazy-loaded) ---- */}
      {isSpeak ? (
        <Suspense
          fallback={
            <div className="ut-clean-root studio studio-embed studio-loading" role="status">
              {uiLang === "zh"
                ? "正在加载 3D 物理声道…"
                : uiLang === "ja"
                  ? "3D 物理声道を読み込み中…"
                  : "Loading physical vocal tract…"}
            </div>
          }
        >
          <RouteAStudio embedded={routeAEmbedded} />
        </Suspense>
      ) : (
        <>
          {/* ---- Tab 1 & Tab 3: 8 Species & Pure-FDTD Beatbox 2-Column Layout ---- */}
          <main className="st-main">
            {/* Left: Full-bleed Clean 3D Vocal Anatomy Hero */}
            <section className="st-stage" aria-label="Live 3D vocal anatomy">
              <div className="st-stage-viewport" ref={stageViewportRef}>
                <Suspense fallback={null}>
                  {isBestiary ? (
                    view.threeD ? <CreatureView3D /> : <CreatureView />
                  ) : (
                    <Face slots={studioBeatSlots} info={studioBeatInfo} showFormants={false} />
                  )}
                </Suspense>

                {(isBestiary ? creatureSounding : beat.playing) && (
                  <div className="st-stage-live" aria-live="polite">
                    <span className="st-live-dot" />
                    <span>{t.live}</span>
                  </div>
                )}

                {/* Floating corner Record + View Settings controls */}
                <div className="st-stage-tools" data-layout="overlay">
                  {recSupported && (
                    <button
                      type="button"
                      className={`st-rec-btn${recState === "recording" ? " recording" : ""}`}
                      onClick={() => (recState === "recording" ? void stopRecording() : void startRecording())}
                      disabled={recState === "starting" || recState === "saving"}
                      title={recState === "recording" ? t.recStopTitle : t.recStartTitle}
                      aria-pressed={recState === "recording"}
                    >
                      <span className="st-rec-dot" aria-hidden="true" />
                      {recState === "starting" ? (
                        <span>{t.recStarting}</span>
                      ) : recState === "saving" ? (
                        <span>{t.recSaving}</span>
                      ) : recState === "recording" ? (
                        <>
                          <span className="st-rec-timer">{formatRecordDuration(recMs)}</span>
                          <span>{t.recStop}</span>
                        </>
                      ) : (
                        <span>{t.recStart}</span>
                      )}
                    </button>
                  )}

                  <div
                    className="st-view-corner"
                    ref={viewMenuRef}
                    onPointerEnter={openViewHover}
                    onPointerLeave={scheduleViewClose}
                  >
                    <button
                      type="button"
                      className={`st-view-trigger${viewMenuOpen ? " on" : ""}${viewPinned ? " pinned" : ""}`}
                      onClick={toggleViewPin}
                      aria-expanded={viewMenuOpen}
                      aria-haspopup="dialog"
                    >
                      <svg className="st-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                        <path
                          fill="currentColor"
                          d="M8 3.2C4.5 3.2 1.7 5.5.8 8c.9 2.5 3.7 4.8 7.2 4.8s6.3-2.3 7.2-4.8C14.3 5.5 11.5 3.2 8 3.2zm0 7.8a3 3 0 110-6 3 3 0 010 6zm0-4.7a1.7 1.7 0 100 3.4 1.7 1.7 0 000-3.4z"
                        />
                      </svg>
                      <span>{t.viewBtn}</span>
                      {extraOverlayCount > 0 && <span className="st-view-count">{extraOverlayCount}</span>}
                    </button>

                    {viewMenuOpen && (
                      <div className="st-view-popover" role="dialog" aria-label={t.viewBtn}>
                        <div className="st-pop-section">
                          <span className="st-pop-label">{t.viewSectionStyle}</span>
                          <div className="st-pop-row">
                            <button
                              type="button"
                              className={`st-chip${view.threeD ? " on" : ""}`}
                              onClick={() => setView({ threeD: !view.threeD })}
                            >
                              3D
                            </button>
                          </div>
                        </div>

                        <div className="st-pop-section">
                          <span className="st-pop-label">{t.viewSectionPhysics}</span>
                          <div className="st-pop-row">
                            {view.threeD && !isBestiary && (
                              <button
                                type="button"
                                className={`st-chip${view.throat ? " on" : ""}`}
                                onClick={() => setView({ throat: !view.throat })}
                                title={t.throatTitle}
                              >
                                {t.throat}
                              </button>
                            )}
                            <button
                              type="button"
                              className={`st-chip${view.particles ? " on" : ""}`}
                              onClick={() => setView({ particles: !view.particles })}
                            >
                              {t.flow}
                            </button>
                            <button
                              type="button"
                              className={`st-chip${view.pressure ? " on" : ""}`}
                              onClick={() => setView({ pressure: !view.pressure })}
                            >
                              {t.pressure}
                            </button>
                          </div>
                        </div>

                        <div className="st-pop-section">
                          <span className="st-pop-label">{t.viewSectionOverlays}</span>
                          <div className="st-pop-row">
                            {view.threeD && !isBestiary && (
                              <button
                                type="button"
                                className={`st-chip emerald${view.partsMap ? " on" : ""}`}
                                onClick={() => setView({ partsMap: !view.partsMap })}
                                title={t.partsTitle}
                              >
                                {t.parts}
                              </button>
                            )}
                            <button
                              type="button"
                              className={`st-chip${view.calipers ? " on" : ""}`}
                              onClick={() => setView({ calipers: !view.calipers })}
                              title={t.hudTitle}
                            >
                              {t.hud}
                            </button>
                            {!isBestiary && (
                              <button
                                type="button"
                                className={`st-chip violet${view.handles ? " on" : ""}`}
                                onClick={() => setView({ handles: !view.handles })}
                                title={t.handlesTitle}
                              >
                                {t.handles}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Recorded clip tray (preview, save, share) */}
                {recClip && (
                  <div className="st-rec-tray" data-layout="overlay" aria-live="polite">
                    {recPreviewOpen && (
                      <div className="st-rec-preview-box">
                        <video className="st-rec-video" src={recClip.url} controls playsInline autoPlay />
                      </div>
                    )}
                    <div className="st-rec-bar">
                      <span className="st-rec-meta">
                        {recClip.ext.toUpperCase()} · {formatRecordDuration(recClip.durationMs)} · {formatFileSize(recClip.file.size)}
                      </span>
                      <div className="st-rec-actions">
                        <button
                          type="button"
                          className={`st-chip${recPreviewOpen ? " on" : ""}`}
                          onClick={() => setRecPreviewOpen((v) => !v)}
                        >
                          {recPreviewOpen ? t.recHidePreview : t.recPreview}
                        </button>
                        <a className="st-rec-save" href={recClip.url} download={recClip.file.name}>
                          {t.recSave}
                        </a>
                        <a
                          className="st-chip"
                          href="https://github.com/babysor/UniThroat"
                          target="_blank"
                          rel="noreferrer"
                          style={{ textDecoration: "none" }}
                          onClick={() => trackEvent("outbound_github_click", { surface: "video_tray" })}
                        >
                          ★ GitHub
                        </a>
                        {typeof navigator.canShare === "function" && navigator.canShare({ files: [recClip.file] }) && (
                          <button
                            type="button"
                            className="st-chip"
                            onClick={() => void navigator.share({ files: [recClip.file] }).catch(() => {})}
                          >
                            {t.recShare}
                          </button>
                        )}
                        <button
                          type="button"
                          className="st-icon-close"
                          onClick={() => {
                            setRecPreviewOpen(false);
                            setRecClip(null);
                          }}
                          aria-label={t.recDismiss}
                          title={t.recDismiss}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {recError && !recClip && (
                  <div className="st-rec-error" data-layout="overlay" role="alert">
                    <span>{recError}</span>
                    <button
                      type="button"
                      className="st-icon-close"
                      onClick={() => setRecError(null)}
                      aria-label={t.recDismiss}
                    >
                      ×
                    </button>
                  </div>
                )}

                {view.threeD && !view.partsMap && !view.calipers && !recClip && !recError && (
                  <span className="st-stage-hint">{t.stageHint}</span>
                )}
              </div>
            </section>

            {/* Right: 8 Species / Pure-FDTD Beatbox Workspace */}
            <aside className="st-workspace">
              {isBestiary && activeCreature ? (
                <>
                  {/* Compact Unified Hero Card: Species + Breeds + Clone Shortcut */}
                  <section
                    className="st-card st-creature-hero"
                    aria-label={isDogMode ? dogLabel[uiLang] : (CREATURE_SPECIES_LABELS[uiLang][activeCreature.id] ?? activeCreature.name)}
                  >
                    <div className="st-section-head">
                      <div className="st-section-title-group">
                        <h2 className="st-section-title">
                          {isDogMode
                            ? `${activeDogBreed?.emoji ?? "🐶"} ${dogLabel[uiLang]}${activeDogBreed ? ` · ${activeDogBreed.name[uiLang]}` : ""}`
                            : `${activeCreature.visual.emoji} ${CREATURE_SPECIES_LABELS[uiLang][activeCreature.id] ?? activeCreature.name}${activeSpeciesBreed ? ` · ${activeSpeciesBreed.name[uiLang]}` : ""}`}
                        </h2>
                      </div>
                      <button
                        type="button"
                        className={`st-chip${bestiaryTab === "clone" ? " on" : ""}`}
                        onClick={() => setBestiaryTab("clone")}
                      >
                        {creatureBodies[activeCreature.id]?.refEmb?.length
                          ? uiLang === "zh"
                            ? "✨ 已用克隆声道"
                            : uiLang === "ja"
                              ? "✨ クローン適用中"
                              : "✨ Cloned Voice"
                          : uiLang === "zh"
                            ? "🎙 克隆主子"
                            : uiLang === "ja"
                              ? "🎙 クローン"
                              : "🎙 Clone Pet"}
                      </button>
                    </div>

                    {/* Row 1: Emoji-only compact 9-species selector */}
                    <div className="st-creature-pills st-creature-pills-compact" role="group" aria-label={t.creatureSpeciesTitle}>
                      {orderedCreatures(CREATURES).map((c) => {
                        const cName = CREATURE_SPECIES_LABELS[uiLang][c.id] ?? c.name;
                        if (c.id === "wolf") {
                          const wolfActive = creature === "wolf" && !isDogMode;
                          return (
                            <div key="dog-and-wolf" style={{ display: "contents" }}>
                              <button
                                type="button"
                                className={`st-creature-pill${isDogMode ? " active" : ""}`}
                                onClick={() => selectDogEntry()}
                                aria-pressed={isDogMode}
                                aria-label={dogLabel[uiLang]}
                                title={`${dogLabel[uiLang]} · ${dogBlurb[uiLang]}`}
                              >
                                <span className="st-creature-pill-emoji" aria-hidden="true">🐶</span>
                              </button>
                              <button
                                type="button"
                                className={`st-creature-pill${wolfActive ? " active" : ""}`}
                                onClick={selectWolfEntry}
                                aria-pressed={wolfActive}
                                aria-label={cName}
                                title={`${cName} · ${c.blurb}`}
                              >
                                <span className="st-creature-pill-emoji" aria-hidden="true">{c.visual.emoji}</span>
                              </button>
                            </div>
                          );
                        }
                        const active = c.id === creature;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            className={`st-creature-pill${active ? " active" : ""}`}
                            onClick={() => {
                              const isSingingNow = engine.latestCreature?.t.call === "__song__";
                              trackEvent("pet_species_select", { species_id: c.id, dog_mode: false });
                              setCreature(c.id);
                              const firstCall = c.calls[0];
                              if (firstCall && !isSingingNow) playCall(firstCall.id);
                            }}
                            aria-pressed={active}
                            aria-label={cName}
                            title={`${cName} · ${c.blurb}`}
                          >
                            <span className="st-creature-pill-emoji" aria-hidden="true">{c.visual.emoji}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Row 2: Breeds (Dog / Cat / Songbird) */}
                    {activeSpeciesBreeds.length > 0 && (
                      <div
                        className="st-creature-pills st-creature-breeds-inline"
                        role="group"
                        aria-label={isDogMode ? dogLabel[uiLang] : activeCreature.name}
                      >
                        {activeSpeciesBreeds.map((b) => {
                          const active = activeSpeciesBreed?.id === b.id;
                          return (
                            <button
                              key={b.id}
                              type="button"
                              className={`st-chip${active ? " on" : ""}`}
                              aria-pressed={active}
                              title={b.tag[uiLang]}
                              onClick={() => selectSpeciesBreed(b.id)}
                            >
                              {b.emoji} {b.name[uiLang]}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* 4-Tab Segmented Workspace */}
                  <div className="st-bestiary-tabs" role="tablist" aria-label="Pet studio modes">
                    {(
                      [
                        { id: "express", label: { zh: "🎭 逗宠 · 表情", en: "🎭 Reactions", ja: "🎭 反応・感情" } },
                        { id: "music", label: { zh: "🎵 唱歌 · 合唱", en: "🎵 Sing & Duet", ja: "🎵 歌・二重唱" } },
                        { id: "clone", label: { zh: "🎙 克隆主子", en: "🎙 Clone Pet", ja: "🎙 クローン" } },
                        { id: "physics", label: { zh: "⚙️ 物理参数", en: "⚙️ Physics", ja: "⚙️ 物理調整" } },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={bestiaryTab === tab.id}
                        className={`st-bestiary-tab${bestiaryTab === tab.id ? " active" : ""}`}
                        onClick={() => {
                          setBestiaryTab(tab.id);
                          trackEvent("pet_tab_switch", { tab: tab.id, species_id: activeCreature.id });
                        }}
                      >
                        {tab.label[uiLang]}
                      </button>
                    ))}
                  </div>

                  {bestiaryTab === "express" && (
                    <>
                      <CreatureEthogramPad />

                      {activeCreature.id !== "cat" && activeCreature.id !== "wolf" && activeCreature.id !== "songbird" && (
                        <section className="st-card st-pet-react-card" aria-label={activeCreature.name}>
                          <div className="st-creature-calls">
                            {activeCreature.calls.map((c) => {
                              const playing = liveCreature?.call === c.id;
                              const callLabel = CREATURE_CALL_LABELS[uiLang][c.id] ?? c.name;
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  className={`st-call-btn${playing ? " playing" : ""}`}
                                  title={c.hint}
                                  onClick={() => {
                                    if (playing) {
                                      engine.stopCall();
                                    } else {
                                      trackEvent("wildlife_call_play", { species_id: activeCreature.id, call_id: c.id });
                                      playCall(c.id);
                                    }
                                  }}
                                >
                                  {playing ? t.stop : callLabel}
                                </button>
                              );
                            })}
                          </div>
                          <p className="st-cc-hint" style={{ margin: 0 }}>
                            {uiLang === "zh"
                              ? "提示：上方切换至 🐱 / 🐶 / 🐦 即可展开 26 种场景情绪表达盘。"
                              : uiLang === "ja"
                                ? "ヒント：上部で 🐱 / 🐶 / 🐦 を選ぶと 26 種の感情発声パッドが使えます。"
                                : "Tip: Pick 🐱 / 🐶 / 🐦 above to unlock the 26-expression Ethogram pad."}
                          </p>
                        </section>
                      )}
                    </>
                  )}

                  {bestiaryTab === "music" &&
                    (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("duet") ? (
                      <>
                        <CreatureDuetStudio />
                        <CreatureSingStudio />
                      </>
                    ) : (
                      <>
                        <CreatureSingStudio />
                        <CreatureDuetStudio />
                      </>
                    ))}

                  {bestiaryTab === "clone" && <CreatureCloneStudio />}

                  {bestiaryTab === "physics" && (
                    <section className="st-card st-creature-params-card" aria-label={t.creatureControlsTitle}>
                      <div className="st-section-head">
                        <div className="st-section-title-group">
                          <h2 className="st-section-title">{t.creatureControlsTitle}</h2>
                        </div>
                        <button
                          type="button"
                          className={`st-chip${hold ? " on" : ""}`}
                          onClick={() => void toggleBreath()}
                          title={t.creatureBreatheTitle}
                          aria-pressed={hold}
                        >
                          {t.creatureBreathe}
                        </button>
                      </div>
                      <div className="st-creature-param-list">
                        {activeCreature.params.map((p) => {
                          const calling = Boolean(liveCreature?.call);
                          const mine = cparams[activeCreature.id]?.[p.key] ?? p.default;
                          const cur = calling ? (liveCreature?.params[p.key] ?? mine) : mine;
                          const useLog = Boolean(p.log && p.min > 0 && p.max > p.min);
                          const norm = useLog
                            ? (Math.log(Math.max(p.min, cur)) - Math.log(p.min)) / (Math.log(p.max) - Math.log(p.min))
                            : (cur - p.min) / Math.max(1e-9, p.max - p.min);
                          const pct = Math.max(0, Math.min(100, norm * 100));
                          return (
                            <label key={p.key} className="st-creature-param-row">
                              <div className="st-creature-param-head">
                                <span>{CREATURE_PARAM_LABELS[uiLang][p.key] ?? p.label}</span>
                                <span className="st-rate-val">{formatCreatureParam(cur, p)}</span>
                              </div>
                              <input
                                className="st-slider"
                                type="range"
                                min={0}
                                max={1000}
                                step={1}
                                value={Math.round(Math.max(0, Math.min(1, norm)) * 1000)}
                                style={{ "--pct": `${pct}%` } as React.CSSProperties}
                                onChange={(e) => {
                                  const tNorm = Number(e.target.value) / 1000;
                                  const nextVal = useLog
                                    ? p.min * Math.pow(p.max / p.min, tNorm)
                                    : p.min + (p.max - p.min) * tNorm;
                                  setCParam(p.key, nextVal);
                                }}
                              />
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </>
              ) : (
                <>
                  <section className="st-card st-beat-hero" aria-label={t.beatboxTitle}>
                    <div className="st-section-head">
                      <div className="st-section-title-group">
                        <h2 className="st-section-title">{t.beatboxTitle}</h2>
                        <span className="st-section-sub">96–192 kHz FDTD</span>
                      </div>
                      <button
                        type="button"
                        className={`st-chip${mic ? " on" : ""}`}
                        onClick={() => setMic(!mic)}
                        title={t.beatboxMicFxTitle}
                        aria-pressed={mic}
                      >
                        {t.beatboxMicFx}
                      </button>
                    </div>
                    <p className="st-creature-blurb">{t.beatboxBlurb}</p>
                    <div className="st-beat-actions">
                      <button
                        type="button"
                        className={`st-speak-btn${beat.playing ? " playing" : ""}`}
                        onClick={() => setBeatPlaying(!beat.playing)}
                      >
                        {beat.playing ? t.beatboxStop : t.beatboxPlay}
                      </button>
                      <div className="st-beat-sliders">
                        <label className="st-rate">
                          <span>{t.beatboxTempo}</span>
                          <input
                            className="st-slider"
                            type="range"
                            min={60}
                            max={240}
                            step={1}
                            value={Math.round(beat.bpm)}
                            style={{ "--pct": `${((beat.bpm - 60) / 180) * 100}%` } as React.CSSProperties}
                            onChange={(e) => setBeatTempo({ bpm: Number(e.target.value) })}
                          />
                          <span className="st-rate-val">{Math.round(beat.bpm)}</span>
                        </label>
                        <label className="st-rate">
                          <span>{t.beatboxSwing}</span>
                          <input
                            className="st-slider"
                            type="range"
                            min={0}
                            max={60}
                            step={1}
                            value={Math.round(beat.swing * 100)}
                            style={{ "--pct": `${(beat.swing / 0.6) * 100}%` } as React.CSSProperties}
                            onChange={(e) => setBeatTempo({ swing: Number(e.target.value) / 100 })}
                          />
                          <span className="st-rate-val">{Math.round(beat.swing * 100)}%</span>
                        </label>
                      </div>
                    </div>
                  </section>

                  <section className="st-card st-beat-presets-card" aria-label={t.beatboxPresetsTitle}>
                    <div className="st-section-head">
                      <h2 className="st-section-title">{t.beatboxPresetsTitle}</h2>
                    </div>
                    <div className="st-beat-presets">
                      {BEAT_PRESETS.map((p) => {
                        const active = beat.preset === p.name;
                        return (
                          <button
                            key={p.name}
                            type="button"
                            className={`st-example-chip${active ? " on" : ""}`}
                            onClick={() => {
                              loadBeatPreset(p.name);
                              setBeatPlaying(true);
                            }}
                          >
                            <span className="st-play-tri" aria-hidden="true">▶</span>
                            <span>{p.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section className="st-card st-beat-pads-card" aria-label={t.beatboxPadsTitle}>
                    <div className="st-section-head">
                      <div className="st-section-title-group">
                        <h2 className="st-section-title">{t.beatboxPadsTitle}</h2>
                        <span className="st-section-sub">{t.beatboxPadsHint}</span>
                      </div>
                    </div>
                    <div className="st-beat-pads">
                      {BEAT_SOUNDS.map((s, i) => (
                        <button
                          key={s.id}
                          type="button"
                          className={`st-beat-pad${litPad === s.id ? " lit" : ""}`}
                          onPointerDown={() => triggerBeatPad(s.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              triggerBeatPad(s.id);
                            }
                          }}
                          title={s.hint}
                        >
                          <span className="st-beat-pad-top">
                            <span className="st-beat-pad-sym">{s.id}</span>
                            <span className="st-beat-pad-key">{(i + 1) % 10}</span>
                          </span>
                          <span className="st-beat-pad-name">{s.name}</span>
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="st-card st-beat-seq-card" aria-label={t.beatboxSeqTitle}>
                    <div className="st-section-head">
                      <h2 className="st-section-title">{t.beatboxSeqTitle}</h2>
                    </div>
                    <div className="st-beat-seq" role="grid" aria-label={t.beatboxSeqTitle}>
                      {BEAT_SOUNDS.map((s) => (
                        <div key={s.id} className="st-beat-seq-row" role="row">
                          <span className="st-beat-seq-lbl" title={s.name}>{s.id}</span>
                          <div className="st-beat-seq-cells" style={{ gridTemplateColumns: `repeat(${beat.steps.length}, minmax(0, 1fr))` }}>
                            {beat.steps.map((st, idx) => {
                              const on = st?.id === s.id;
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  role="gridcell"
                                  className={`st-beat-cell${on ? " on" : ""}${idx === beatStepNow ? " now" : ""}${idx % 4 === 0 ? " downbeat" : ""}`}
                                  onClick={() => toggleBeatStep(idx, s.id)}
                                  aria-pressed={on}
                                  aria-label={`${s.name} step ${idx + 1}`}
                                />
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              )}
            </aside>
          </main>

          {/* ---- Floating Airway Diagnostics & Physics Lab Drawer (for 8 Species & Beatbox) ---- */}
          {labOpen && (
            <section
              ref={labDrawerRef}
              className="st-lab-drawer"
              role="dialog"
              aria-label={t.labTitle}
              onPointerEnter={openLabHover}
              onPointerLeave={scheduleLabClose}
              onPointerDown={() => {
                labDraggingRef.current = true;
                cancelLabClose();
              }}
            >
              <div className="st-lab-head">
                <h2 className="st-lab-title">{t.labTitle}</h2>
                <button type="button" className="st-icon-close" onClick={closeLab} aria-label={t.labClose}>
                  ×
                </button>
              </div>

              {!isBestiary && (
                <div className="st-lab-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={labTab === "monitor"}
                    className={`st-lab-tab${labTab === "monitor" ? " on" : ""}`}
                    onClick={() => setLabTab("monitor")}
                  >
                    {t.tabAirway}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={labTab === "physics"}
                    className={`st-lab-tab${labTab === "physics" ? " on" : ""}`}
                    onClick={() => setLabTab("physics")}
                  >
                    {t.labTabPhysics}
                  </button>
                </div>
              )}

              <div className="st-lab-body">
                {(isBestiary || labTab === "monitor") && (
                  <div className="st-lab-monitor">
                    {isBestiary ? (
                      <div className="st-monitor-canvas" style={{ height: 220 }}>
                        <CreatureTubes />
                      </div>
                    ) : (
                      <div className="st-airway-split">
                        <div className="st-mini-pane">
                          <span className="st-mini-label">{t.areaTube}</span>
                          <div className="st-monitor-canvas">
                            <TubeView />
                          </div>
                        </div>
                        <div className="st-mini-pane">
                          <span className="st-mini-label">{t.vocalFolds}</span>
                          <div className="st-monitor-canvas">
                            <Stroboscope />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!isBestiary && labTab === "physics" && (
                  <div className="st-lab-physics">
                    <div className="st-lab-toolbar">
                      <button
                        type="button"
                        className={`st-chip${tuning.nasalOpen >= 0.5 ? " on" : ""}`}
                        onClick={() => setTuning({ nasalOpen: tuning.nasalOpen >= 0.5 ? 0 : 1 })}
                        title={t.nasalTitle}
                      >
                        {tuning.nasalOpen >= 0.5 ? t.nasalOn : t.nasalOff}
                      </button>
                      <button
                        type="button"
                        className="st-chip"
                        onClick={() => setTuning({ ...baseTuning, nasalOpen: 1 })}
                      >
                        {t.reset}
                      </button>
                    </div>

                    <div className="st-var-groups">
                      <div className="st-var-group">
                        <div className="st-var-group-label">{t.groupGlottis}</div>
                        <div className="st-var-list">
                          <VarSlider
                            label={t.vars.chink[0]}
                            title={t.vars.chink[1]}
                            resetHint={t.doubleClickReset}
                            value={tuning.chinkScale}
                            defaultVal={baseTuning.chinkScale}
                            min={0}
                            max={1.5}
                            step={0.01}
                            display={`${tuning.chinkScale.toFixed(2)}×`}
                            onChange={(v) => setTuning({ chinkScale: v })}
                          />
                          <VarSlider
                            label={t.vars.oq[0]}
                            title={t.vars.oq[1]}
                            resetHint={t.doubleClickReset}
                            value={tuning.oqOffset}
                            defaultVal={baseTuning.oqOffset}
                            min={-0.15}
                            max={0.2}
                            step={0.01}
                            display={`${tuning.oqOffset >= 0 ? "+" : ""}${tuning.oqOffset.toFixed(2)}`}
                            onChange={(v) => setTuning({ oqOffset: v })}
                          />
                        </div>
                      </div>

                      <div className="st-var-group">
                        <div className="st-var-group-label">{t.groupTract}</div>
                        <div className="st-var-list">
                          <VarSlider
                            label={t.vars.zeta[0]}
                            title={t.vars.zeta[1]}
                            resetHint={t.doubleClickReset}
                            value={tuning.articZeta}
                            defaultVal={baseTuning.articZeta}
                            min={0.8}
                            max={1.5}
                            step={0.01}
                            display={`${tuning.articZeta.toFixed(2)} ζ`}
                            onChange={(v) => setTuning({ articZeta: v })}
                          />
                          <VarSlider
                            label={t.vars.lipRad[0]}
                            title={t.vars.lipRad[1]}
                            resetHint={t.doubleClickReset}
                            value={tuning.lipRad}
                            defaultVal={baseTuning.lipRad}
                            min={0.8}
                            max={2.2}
                            step={0.02}
                            display={`${tuning.lipRad.toFixed(2)}×`}
                            onChange={(v) => setTuning({ lipRad: v })}
                          />
                          <VarSlider
                            label={t.vars.wallDamp[0]}
                            title={t.vars.wallDamp[1]}
                            resetHint={t.doubleClickReset}
                            value={tuning.wallDamping}
                            defaultVal={baseTuning.wallDamping}
                            min={0.4}
                            max={2.0}
                            step={0.02}
                            display={`${tuning.wallDamping.toFixed(2)}×`}
                            onChange={(v) => setTuning({ wallDamping: v })}
                          />
                          <VarSlider
                            label={t.vars.turb[0]}
                            title={t.vars.turb[1]}
                            resetHint={t.doubleClickReset}
                            value={tuning.turbScale}
                            defaultVal={baseTuning.turbScale}
                            min={0.3}
                            max={2.0}
                            step={0.02}
                            display={`${tuning.turbScale.toFixed(2)}×`}
                            onChange={(v) => setTuning({ turbScale: v })}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
