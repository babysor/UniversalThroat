/**
 * Animal Singing & Interactive Melody Arranger (`CreatureSingStudio`).
 *
 * Lets users pick classic melodies or click-compose custom note sequences on a compact
 * diatonic piano-roll (C4–E5 + rests + beat lengths), adjust BPM & transposition, share
 * deep-links (`?mode=bestiary&species=...&song=...` or `&melody=...`), and hear any of the
 * 8 physical animal vocal tracts (or active dog/cat breed) sing in tune via Rust
 * `plan_creature_song` (`__song__`).
 */
import { useEffect, useRef, useState } from "react";
import { engine } from "../../audio/AudioEngine.ts";
import { creatureById } from "../../wasm/engine.ts";
import { matchClosestBreed } from "../creatureBreeds.ts";
import { useLiveCreature } from "../creatureLive.ts";
import { useUiLang, type UiLang } from "../i18n.ts";
import { useStore } from "../store.ts";
import { trackEvent } from "../analytics.ts";

interface MelodyStep {
  /** MIDI note (60 = C4 .. 76 = E5), or 0 for a rest. */
  midi: number;
  /** Duration in beats (0.5, 1, or 2). */
  beats: number;
}

interface AnimalSongPreset {
  id: string;
  emoji: string;
  name: Record<UiLang, string>;
  bpm: number;
  steps: MelodyStep[];
}

const SCALE_ROWS: readonly { midi: number; label: string }[] = [
  { midi: 76, label: "E5" },
  { midi: 74, label: "D5" },
  { midi: 72, label: "C5" },
  { midi: 71, label: "B4" },
  { midi: 69, label: "A4" },
  { midi: 67, label: "G4" },
  { midi: 65, label: "F4" },
  { midi: 64, label: "E4" },
  { midi: 62, label: "D4" },
  { midi: 60, label: "C4" },
];

const SONG_PRESETS: readonly AnimalSongPreset[] = [
  {
    id: "twinkle",
    emoji: "⭐",
    name: { zh: "小星星", en: "Twinkle", ja: "きらきら星" },
    bpm: 112,
    steps: [
      { midi: 60, beats: 1 }, { midi: 60, beats: 1 }, { midi: 67, beats: 1 }, { midi: 67, beats: 1 },
      { midi: 69, beats: 1 }, { midi: 69, beats: 1 }, { midi: 67, beats: 2 },
      { midi: 65, beats: 1 }, { midi: 65, beats: 1 }, { midi: 64, beats: 1 }, { midi: 64, beats: 1 },
      { midi: 62, beats: 1 }, { midi: 62, beats: 1 }, { midi: 60, beats: 2 },
    ],
  },
  {
    id: "ode",
    emoji: "🎵",
    name: { zh: "欢乐颂", en: "Ode to Joy", ja: "歓喜の歌" },
    bpm: 118,
    steps: [
      { midi: 64, beats: 1 }, { midi: 64, beats: 1 }, { midi: 65, beats: 1 }, { midi: 67, beats: 1 },
      { midi: 67, beats: 1 }, { midi: 65, beats: 1 }, { midi: 64, beats: 1 }, { midi: 62, beats: 1 },
      { midi: 60, beats: 1 }, { midi: 60, beats: 1 }, { midi: 62, beats: 1 }, { midi: 64, beats: 1 },
      { midi: 64, beats: 1.5 }, { midi: 62, beats: 0.5 }, { midi: 62, beats: 2 },
    ],
  },
  {
    id: "jingle",
    emoji: "🔔",
    name: { zh: "铃儿响叮当", en: "Jingle Bells", ja: "ジングルベル" },
    bpm: 132,
    steps: [
      { midi: 64, beats: 1 }, { midi: 64, beats: 1 }, { midi: 64, beats: 2 },
      { midi: 64, beats: 1 }, { midi: 64, beats: 1 }, { midi: 64, beats: 2 },
      { midi: 64, beats: 1 }, { midi: 67, beats: 1 }, { midi: 60, beats: 1 }, { midi: 62, beats: 1 },
      { midi: 64, beats: 2 },
    ],
  },
  {
    id: "birthday",
    emoji: "🎂",
    name: { zh: "生日快乐", en: "Birthday", ja: "ハッピーバースデー" },
    bpm: 114,
    steps: [
      { midi: 60, beats: 0.5 }, { midi: 60, beats: 0.5 }, { midi: 62, beats: 1 }, { midi: 60, beats: 1 },
      { midi: 65, beats: 1 }, { midi: 64, beats: 2 },
      { midi: 60, beats: 0.5 }, { midi: 60, beats: 0.5 }, { midi: 62, beats: 1 }, { midi: 60, beats: 1 },
      { midi: 67, beats: 1 }, { midi: 65, beats: 2 },
    ],
  },
  {
    id: "lamb",
    emoji: "🐑",
    name: { zh: "小羊羔", en: "Little Lamb", ja: "メリーさんの羊" },
    bpm: 120,
    steps: [
      { midi: 64, beats: 1 }, { midi: 62, beats: 1 }, { midi: 60, beats: 1 }, { midi: 62, beats: 1 },
      { midi: 64, beats: 1 }, { midi: 64, beats: 1 }, { midi: 64, beats: 2 },
      { midi: 62, beats: 1 }, { midi: 62, beats: 1 }, { midi: 62, beats: 2 },
      { midi: 64, beats: 1 }, { midi: 67, beats: 1 }, { midi: 67, beats: 2 },
    ],
  },
  {
    id: "penta",
    emoji: "🐾",
    name: { zh: "五声小调", en: "Pentatonic", ja: "五音階" },
    bpm: 108,
    steps: [
      { midi: 60, beats: 1 }, { midi: 62, beats: 1 }, { midi: 64, beats: 1 }, { midi: 67, beats: 1 },
      { midi: 69, beats: 1 }, { midi: 72, beats: 2 }, { midi: 0, beats: 0.5 },
      { midi: 69, beats: 0.5 }, { midi: 67, beats: 1 }, { midi: 64, beats: 1 }, { midi: 62, beats: 1 }, { midi: 60, beats: 2 },
    ],
  },
];

const COPY: Record<UiLang, {
  title: string;
  sing: string;
  stop: string;
  arrangeToggle: string;
  hideArrange: string;
  share: string;
  copied: string;
  deepLinkReady: (who: string, song: string) => string;
  dogBarkSing: string;
  dogHowlSing: string;
  bpm: string;
  key: string;
  shuffle: string;
  addStep: string;
  removeStep: string;
  clear: string;
  hint: string;
}> = {
  zh: {
    title: "动物唱歌 · 旋律编排",
    sing: "开唱",
    stop: "停止",
    arrangeToggle: "编排音符",
    hideArrange: "收起编排",
    share: "分享链接",
    copied: "已复制",
    deepLinkReady: (who, song) => `▶ 点此立即试听：${who} 演唱《${song}》`,
    dogBarkSing: "🐶 汪汪弹唱",
    dogHowlSing: "🐺 狼嚎美声",
    bpm: "速度",
    key: "移调",
    shuffle: "随机旋律",
    addStep: "+ 音符",
    removeStep: "− 音符",
    clear: "清空",
    hint: "点击格子编排音高（再点设休止），点底部节拍切换 ½/1/2 拍；演唱时可随时切换上方物种。",
  },
  en: {
    title: "Animal Singing & Arranger",
    sing: "Sing",
    stop: "Stop",
    arrangeToggle: "Arrange",
    hideArrange: "Hide Grid",
    share: "Share",
    copied: "Copied",
    deepLinkReady: (who, song) => `▶ Tap to Listen: ${who} singing "${song}"`,
    dogBarkSing: "🐶 Bark Sing",
    dogHowlSing: "🐺 Melodic Howl",
    bpm: "BPM",
    key: "Key",
    shuffle: "Random",
    addStep: "+ Step",
    removeStep: "− Step",
    clear: "Clear",
    hint: "Click cells to set pitch (click again for rest), tap beat badges to cycle ½/1/2 beats; switch species live while singing.",
  },
  ja: {
    title: "動物ソング・メロディ編曲",
    sing: "歌う",
    stop: "停止",
    arrangeToggle: "音符を編集",
    hideArrange: "閉じる",
    share: "リンク共有",
    copied: "コピー済",
    deepLinkReady: (who, song) => `▶ タップして再生：${who} が歌う「${song}」`,
    dogBarkSing: "🐶 ワンワン歌唱",
    dogHowlSing: "🐺 遠吠え歌唱",
    bpm: "テンポ",
    key: "移調",
    shuffle: "ランダム",
    addStep: "+ 音符",
    removeStep: "− 音符",
    clear: "クリア",
    hint: "マスをクリックして音程を設定（再クリックで休符）、下の拍ボタンで ½/1/2 拍を切替。歌いながら動物変更可能。",
  },
};

const PENTA_POOL = [60, 62, 64, 67, 69, 72, 74];

function cycleBeats(b: number): number {
  if (b < 0.75) return 1;
  if (b < 1.5) return 2;
  return 0.5;
}

function fmtBeats(b: number): string {
  if (b <= 0.6) return "½";
  if (b >= 1.75) return "2";
  if (b >= 1.25) return "1.5";
  return "1";
}

function parseMelodyParam(raw: string | null): MelodyStep[] | null {
  if (!raw) return null;
  const out: MelodyStep[] = [];
  for (const part of raw.split(",")) {
    const [mStr, bStr] = part.split(":");
    const midi = Number(mStr);
    const beats = bStr ? Number(bStr) : 1;
    if (!Number.isFinite(midi) || !Number.isFinite(beats) || beats <= 0 || beats > 4) continue;
    const clampedMidi = midi <= 0 ? 0 : Math.max(48, Math.min(84, Math.round(midi)));
    out.push({ midi: clampedMidi, beats: Math.max(0.25, Math.min(4, beats)) });
    if (out.length >= 24) break;
  }
  return out.some((s) => s.midi > 0) ? out : null;
}

function readInitialDeepLink(): {
  presetId: string;
  steps: MelodyStep[];
  bpm: number;
  keyShift: number;
  dogStyle: 0 | 1 | null;
  fromDeepLink: boolean;
  openGrid: boolean;
} {
  const sp = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const customSteps = parseMelodyParam(sp?.get("melody") ?? null);
  const songParam = sp?.get("song") ?? null;
  const styleParam = sp?.get("style")?.toLowerCase() ?? null;
  const dogStyle: 0 | 1 | null =
    styleParam === "bark" || styleParam === "1"
      ? 1
      : styleParam === "howl" || styleParam === "0"
        ? 0
        : null;
  const matchedPreset = songParam ? SONG_PRESETS.find((p) => p.id === songParam) : undefined;
  const bpmRaw = sp?.get("bpm");
  const keyRaw = sp?.get("key");
  const parsedBpm = bpmRaw && Number.isFinite(Number(bpmRaw)) ? Math.max(64, Math.min(176, Math.round(Number(bpmRaw)))) : null;
  const parsedKey = keyRaw && Number.isFinite(Number(keyRaw)) ? Math.max(-12, Math.min(12, Math.round(Number(keyRaw)))) : 0;

  if (customSteps) {
    return {
      presetId: "custom",
      steps: customSteps,
      bpm: parsedBpm ?? 116,
      keyShift: parsedKey,
      dogStyle,
      fromDeepLink: true,
      openGrid: true,
    };
  }
  const base = matchedPreset ?? SONG_PRESETS[0];
  return {
    presetId: base.id,
    steps: base.steps.map((s) => ({ ...s })),
    bpm: parsedBpm ?? base.bpm,
    keyShift: parsedKey,
    dogStyle,
    fromDeepLink: Boolean(matchedPreset),
    openGrid: sp?.get("arrange") === "1",
  };
}

function isBarkingDogBreed(breedId: string | null): boolean {
  return Boolean(breedId && breedId.startsWith("dog_") && breedId !== "dog_husky");
}

export function CreatureSingStudio() {
  const uiLang = useUiLang();
  const copy = COPY[uiLang];
  const creature = useStore((s) => s.creature);
  const creatureBodies = useStore((s) => s.creatureBodies);
  const singCustomCreatureMelody = useStore((s) => s.singCustomCreatureMelody);
  const live = useLiveCreature(creature);
  const activeDef = creatureById(creature);
  const singing = live?.call === "__song__";

  const [initCfg] = useState(readInitialDeepLink);
  const [presetId, setPresetId] = useState<string>(initCfg.presetId);
  const [steps, setSteps] = useState<MelodyStep[]>(initCfg.steps);
  const [bpm, setBpm] = useState<number>(initCfg.bpm);
  const [keyShift, setKeyShift] = useState<number>(initCfg.keyShift);
  const [dogStyleOverride, setDogStyleOverride] = useState<0 | 1 | null>(initCfg.dogStyle);
  const [expanded, setExpanded] = useState<boolean>(initCfg.openGrid);
  const [pendingDeepLink, setPendingDeepLink] = useState<boolean>(initCfg.fromDeepLink);
  const [copied, setCopied] = useState<boolean>(false);

  const activeBody = creatureBodies[creature];
  const matchedBreed =
    activeBody && (creature === "wolf" || creature === "cat" || creature === "songbird")
      ? matchClosestBreed(creature, activeBody)
      : null;
  const activeBreedId = matchedBreed && matchedBreed.distance < 0.25 ? matchedBreed.breed.id : null;
  const effectiveDogStyle: 0 | 1 =
    creature === "wolf" ? (dogStyleOverride ?? (isBarkingDogBreed(activeBreedId) ? 1 : 0)) : 0;

  const prevCreatureRef = useRef(creature);
  const prevBreedRef = useRef(activeBreedId);
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const keyRef = useRef(keyShift);
  keyRef.current = keyShift;
  const styleRef = useRef<0 | 1>(effectiveDogStyle);
  styleRef.current = effectiveDogStyle;

  const playMelody = (
    nextSteps: MelodyStep[] = stepsRef.current,
    nextBpm = bpmRef.current,
    nextKey = keyRef.current,
    nextStyle: 0 | 1 = styleRef.current,
  ) => {
    const notes: [number, number][] = nextSteps.map((s) => [s.midi, s.beats]);
    if (!notes.some(([m]) => m > 0)) return;
    setPendingDeepLink(false);
    trackEvent("pet_sing_play", { species_id: creature, preset_id: presetId });
    singCustomCreatureMelody(notes, nextBpm, nextKey, creature === "wolf" ? nextStyle : 0);
  };

  // When switching between barking dog breeds and Husky/Wolf, let breed auto-pick Bark Sing vs Howl.
  useEffect(() => {
    if (prevBreedRef.current !== activeBreedId) {
      prevBreedRef.current = activeBreedId;
      if (creature === "wolf") {
        setDogStyleOverride(null);
        const autoStyle: 0 | 1 = isBarkingDogBreed(activeBreedId) ? 1 : 0;
        if (engine.latestCreature?.t.call === "__song__") {
          playMelody(stepsRef.current, bpmRef.current, keyRef.current, autoStyle);
        }
      }
    }
  }, [activeBreedId, creature]);

  // If the user switches species while a custom arranged song is playing, hand over our arranged melody seamlessly.
  useEffect(() => {
    if (prevCreatureRef.current !== creature) {
      prevCreatureRef.current = creature;
      if (engine.latestCreature?.t.call === "__song__") {
        playMelody();
      }
    }
  }, [creature]);

  const handleSelectPreset = (p: AnimalSongPreset) => {
    const nextSteps = p.steps.map((s) => ({ ...s }));
    setPresetId(p.id);
    setSteps(nextSteps);
    setBpm(p.bpm);
    playMelody(nextSteps, p.bpm, keyShift);
  };

  const handleCellClick = (stepIdx: number, midi: number) => {
    setPresetId("custom");
    setSteps((prev) =>
      prev.map((s, idx) => (idx === stepIdx ? { ...s, midi: s.midi === midi ? 0 : midi } : s)),
    );
  };

  const handleCycleBeat = (stepIdx: number) => {
    setPresetId("custom");
    setSteps((prev) =>
      prev.map((s, idx) => (idx === stepIdx ? { ...s, beats: cycleBeats(s.beats) } : s)),
    );
  };

  const handleShuffle = () => {
    const n = Math.max(8, Math.min(12, steps.length));
    let last = 64;
    const next: MelodyStep[] = [];
    for (let i = 0; i < n; i++) {
      if (i === n - 1) {
        next.push({ midi: 60, beats: 2 });
        continue;
      }
      if (i > 0 && i % 4 === 3 && Math.random() < 0.25) {
        next.push({ midi: 0, beats: 0.5 });
        continue;
      }
      const choices = PENTA_POOL.filter((m) => Math.abs(m - last) <= 5);
      const pick = choices[Math.floor(Math.random() * choices.length)] ?? 64;
      last = pick;
      next.push({ midi: pick, beats: Math.random() < 0.22 ? 0.5 : 1 });
    }
    setPresetId("custom");
    setSteps(next);
    playMelody(next, bpm, keyShift);
  };

  const handleAddStep = () => {
    if (steps.length >= 24) return;
    setPresetId("custom");
    setSteps((prev) => [...prev, { midi: 64, beats: 1 }]);
  };

  const handleRemoveStep = () => {
    if (steps.length <= 4) return;
    setPresetId("custom");
    setSteps((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setPresetId("custom");
    setSteps((prev) => prev.map((s) => ({ ...s, midi: 0 })));
  };

  const handleCopyShareLink = () => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("mode", "bestiary");
    const isDogShare = creature === "wolf" && Boolean(activeBody);
    url.searchParams.set("species", isDogShare ? "dog" : creature);
    if (activeBreedId) {
      url.searchParams.set("breed", activeBreedId);
    }
    if (creature === "wolf") {
      url.searchParams.set("style", effectiveDogStyle === 1 ? "bark" : "howl");
    }
    if (presetId !== "custom") {
      url.searchParams.set("song", presetId);
    } else {
      url.searchParams.set("melody", steps.map((s) => `${s.midi}:${s.beats}`).join(","));
      url.searchParams.set("bpm", String(bpm));
    }
    if (keyShift !== 0) url.searchParams.set("key", String(keyShift));
    void navigator.clipboard?.writeText(url.toString()).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDogStyle = (next: 0 | 1) => {
    setDogStyleOverride(next);
    if (singing) playMelody(steps, bpm, keyShift, next);
  };

  const hasNotes = steps.some((s) => s.midi > 0);
  const currentPreset = SONG_PRESETS.find((p) => p.id === presetId);
  const activeSongLabel = currentPreset
    ? currentPreset.name[uiLang]
    : uiLang === "zh"
      ? "自定义旋律"
      : uiLang === "ja"
        ? "カスタム"
        : "Custom";
  const activeBreedLabel = matchedBreed && matchedBreed.distance < 0.25 ? `${matchedBreed.breed.emoji} ${matchedBreed.breed.name[uiLang]}` : null;
  const activeEmoji = matchedBreed && matchedBreed.distance < 0.25
    ? matchedBreed.breed.emoji
    : creature === "wolf" && activeBody
      ? "🐶"
      : activeDef?.visual.emoji ?? "";
  const dogWord = uiLang === "zh" ? "🐶 狗狗" : uiLang === "ja" ? "🐶 犬" : "🐶 Dog";
  const activeSingerLabel = activeBreedLabel ?? (creature === "wolf" && activeBody ? dogWord : activeDef ? `${activeDef.visual.emoji} ${activeDef.name}` : creature);

  return (
    <section className="st-card st-sing-card" aria-label={copy.title}>
      <div className="st-section-head">
        <div className="st-section-title-group">
          <h2 className="st-section-title">
            {activeEmoji ? `${activeEmoji} ` : ""}
            {copy.title}
          </h2>
        </div>
        <div className="st-sing-head-actions">
          <button
            type="button"
            className="st-chip"
            onClick={handleCopyShareLink}
            title={copy.share}
          >
            {copied ? `✓ ${copy.copied}` : `🔗 ${copy.share}`}
          </button>
          <button
            type="button"
            className={`st-chip${expanded ? " on" : ""}`}
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
          >
            {expanded ? copy.hideArrange : copy.arrangeToggle}
          </button>
          <button
            type="button"
            className={`st-call-btn st-sing-play-btn${singing ? " playing" : ""}`}
            disabled={!singing && !hasNotes}
            onClick={() => (singing ? engine.stopCall() : playMelody())}
          >
            {singing ? `⏹ ${copy.stop}` : `▶ ${copy.sing}`}
          </button>
        </div>
      </div>

      {pendingDeepLink && !singing && hasNotes && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="st-sing-deeplink-cta"
            style={{ flex: "1 1 auto" }}
            onClick={() => playMelody()}
          >
            {copy.deepLinkReady(activeSingerLabel, activeSongLabel)}
          </button>
          <a
            className="st-chip"
            href="https://github.com/babysor/UniThroat"
            target="_blank"
            rel="noreferrer"
            style={{ textDecoration: "none", whiteSpace: "nowrap" }}
            onClick={() => trackEvent("outbound_github_click", { surface: "sing_banner" })}
          >
            {uiLang === "zh" ? "★ 点 Star" : "★ GitHub"}
          </a>
        </div>
      )}

      {/* Canine singing style toggle: Pitched-Bark ("Woof!") vs Melodic Howl */}
      {creature === "wolf" && (
        <div className="st-sing-presets" role="group" aria-label="Canine singing style">
          <button
            type="button"
            className={`st-chip${effectiveDogStyle === 1 ? " on" : ""}`}
            aria-pressed={effectiveDogStyle === 1}
            onClick={() => handleDogStyle(1)}
          >
            {copy.dogBarkSing}
          </button>
          <button
            type="button"
            className={`st-chip${effectiveDogStyle === 0 ? " on" : ""}`}
            aria-pressed={effectiveDogStyle === 0}
            onClick={() => handleDogStyle(0)}
          >
            {copy.dogHowlSing}
          </button>
        </div>
      )}

      {/* Preset melodies */}
      <div className="st-sing-presets" role="group" aria-label={copy.title}>
        {SONG_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`st-sing-preset-chip${presetId === p.id ? " active" : ""}`}
            aria-pressed={presetId === p.id}
            onClick={() => handleSelectPreset(p)}
          >
            <span aria-hidden="true">{p.emoji}</span>
            <span>{p.name[uiLang]}</span>
          </button>
        ))}
      </div>

      {/* Compact tempo & transposition controls */}
      <div className="st-sing-controls">
        <label className="st-sing-slider">
          <span className="st-sing-slider-lbl">
            <span>{copy.bpm}</span>
            <span className="st-rate-val">{bpm}</span>
          </span>
          <input
            className="st-slider"
            type="range"
            min={64}
            max={176}
            step={2}
            value={bpm}
            style={{ "--pct": `${Math.round(((bpm - 64) / (176 - 64)) * 100)}%` } as React.CSSProperties}
            onChange={(e) => setBpm(Number(e.target.value))}
          />
        </label>
        <label className="st-sing-slider">
          <span className="st-sing-slider-lbl">
            <span>{copy.key}</span>
            <span className="st-rate-val">{keyShift > 0 ? `+${keyShift}` : keyShift} st</span>
          </span>
          <input
            className="st-slider"
            type="range"
            min={-12}
            max={12}
            step={1}
            value={keyShift}
            style={{ "--pct": `${Math.round(((keyShift + 12) / 24) * 100)}%` } as React.CSSProperties}
            onChange={(e) => setKeyShift(Number(e.target.value))}
          />
        </label>
      </div>

      {/* Interactive Piano-Roll Melody Arranger */}
      {expanded && (
        <div className="st-sing-arranger">
          <div className="st-sing-arranger-tools">
            <button type="button" className="st-chip" onClick={handleShuffle}>
              🎲 {copy.shuffle}
            </button>
            <button type="button" className="st-chip" onClick={handleAddStep} disabled={steps.length >= 24}>
              {copy.addStep}
            </button>
            <button type="button" className="st-chip" onClick={handleRemoveStep} disabled={steps.length <= 4}>
              {copy.removeStep}
            </button>
            <button type="button" className="st-chip" onClick={handleClear}>
              {copy.clear}
            </button>
          </div>

          <div className="st-sing-grid-scroll">
            <div
              className="st-sing-grid"
              style={{ gridTemplateColumns: `34px repeat(${steps.length}, minmax(24px, 1fr))` }}
            >
              {SCALE_ROWS.map((row) => (
                <div key={row.midi} className="st-sing-row-wrap">
                  <span className="st-sing-note-lbl">{row.label}</span>
                  {steps.map((st, idx) => {
                    const on = st.midi === row.midi;
                    return (
                      <button
                        key={idx}
                        type="button"
                        className={`st-sing-cell${on ? " on" : ""}${idx % 4 === 0 ? " bar" : ""}`}
                        aria-label={`Step ${idx + 1} ${row.label}`}
                        aria-pressed={on}
                        onClick={() => handleCellClick(idx, row.midi)}
                      />
                    );
                  })}
                </div>
              ))}
              <div className="st-sing-row-wrap st-sing-beats-row">
                <span className="st-sing-note-lbl">♩</span>
                {steps.map((st, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`st-sing-beat-btn${st.midi === 0 ? " rest" : ""}`}
                    title={`Step ${idx + 1}: ${st.beats} beat(s)`}
                    onClick={() => handleCycleBeat(idx)}
                  >
                    {fmtBeats(st.beats)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <p className="st-sing-hint">{copy.hint}</p>
        </div>
      )}
    </section>
  );
}
