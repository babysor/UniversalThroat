/**
 * Expressive Pet Vocalization Studio (`CreatureEthogramPad`):
 *  - 26 behaviorally-grounded Cat (10) / Dog (10) / Songbird (6) vocalizations across 4 scenes
 *  - Continuous Arousal & Urgency physical modulators
 *  - Composable 2–4 unit pet sentence sequencer
 *  - Automatically inherits the user's cloned pet `CreatureBodyProfile`
 */
import { useMemo, useState } from "react";
import { engine } from "../../audio/AudioEngine.ts";
import { isCloneSpecies } from "../creatureCloneDsp.ts";
import {
  ETHOGRAM_SCENES,
  composeEthogramSequence,
  ethogramById,
  ethogramForSpecies,
  modulateEthogramKeys,
  type EthogramEntry,
  type EthogramSceneId,
} from "../creatureEthogram.ts";
import { useLiveCreature } from "../creatureLive.ts";
import { useUiLang, type UiLang } from "../i18n.ts";
import { useStore } from "../store.ts";
import { trackEvent } from "../analytics.ts";

const COPY: Record<
  UiLang,
  {
    title: string;
    allScenes: string;
    arousal: string;
    urgency: string;
    clonedActive: string;
    composeHint: string;
    playSeq: string;
    clearSeq: string;
    stop: string;
    cautionTip: string;
    hint: string;
    peakNote: string;
    peakStar: string;
    dismiss: string;
  }
> = {
  zh: {
    title: "🎭 26 种情绪与场景表达盘（可组合语句）",
    allScenes: "全部",
    arousal: "兴奋度 Arousal",
    urgency: "急切度 Urgency",
    clonedActive: "✨ 全部表达已自动切换为你克隆的主子声道",
    composeHint: "点右上角 + 可串联 2–4 个表达组成句子",
    playSeq: "播放组合语句",
    clearSeq: "清空",
    stop: "停止",
    cautionTip: "偏警觉/防御声学信号，逗宠时请酌情外放",
    hint: "点击任意表达立即通过 3D 物理喉咙实时合成 · 拖动上方兴奋度/急切度可连续改变语气与节奏",
    peakNote: "纯 Rust 物理声道 · MIT 开源",
    peakStar: "★ GitHub 点 Star ↗",
    dismiss: "收起",
  },
  en: {
    title: "🎭 26-Expression Ethogram Pad & Composer",
    allScenes: "All",
    arousal: "Arousal",
    urgency: "Urgency",
    clonedActive: "✨ All expressions are using your cloned pet’s throat",
    composeHint: "Tap + to chain 2–4 calls into a custom phrase",
    playSeq: "Play Phrase",
    clearSeq: "Clear",
    stop: "Stop",
    cautionTip: "Alert/defensive vocalization — avoid stressing real pets",
    hint: "Tap any expression to synthesize live via FDTD · drag Arousal & Urgency sliders to continuously morph intensity and tempo",
    peakNote: "Pure-Rust 3D physical vocal tract · MIT",
    peakStar: "★ Star on GitHub ↗",
    dismiss: "Dismiss",
  },
  ja: {
    title: "🎭 26種の感情・シーン発声パッド（連結対応）",
    allScenes: "すべて",
    arousal: "興奮度 Arousal",
    urgency: "急ぎ度 Urgency",
    clonedActive: "✨ すべての発声にクローン済みペット声道を自動適用中",
    composeHint: "+ で2〜4個の発声を連続フレーズに連結できます",
    playSeq: "連結再生",
    clearSeq: "クリア",
    stop: "停止",
    cautionTip: "警戒・威嚇音のためペットへの再生にご注意ください",
    hint: "タップで3D物理声道から即合成・上のスライダーで興奮度とスピードを連続調整できます",
    peakNote: "純Rust物理声道 · MIT オープンソース",
    peakStar: "★ GitHub で Star ↗",
    dismiss: "閉じる",
  },
};

export function CreatureEthogramPad() {
  const uiLang = useUiLang();
  const copy = COPY[uiLang];
  const creature = useStore((s) => s.creature);
  const creatureBodies = useStore((s) => s.creatureBodies);
  const playCustomCall = useStore((s) => s.playCustomCall);
  const live = useLiveCreature(creature);

  const [scene, setScene] = useState<EthogramSceneId | "all">("all");
  const [arousal, setArousal] = useState(0.5);
  const [urgency, setUrgency] = useState(0.5);
  const [sequenceIds, setSequenceIds] = useState<string[]>([]);
  const [playCount, setPlayCount] = useState(0);
  const [starDismissed, setStarDismissed] = useState(false);

  const isPet = isCloneSpecies(creature);
  const allEntries = useMemo(() => (isPet ? ethogramForSpecies(creature) : []), [creature, isPet]);
  const visibleEntries = useMemo(
    () => (scene === "all" ? allEntries : allEntries.filter((e) => e.scene === scene)),
    [allEntries, scene],
  );

  const activeBody = creatureBodies[creature];
  const hasClonedVoice = Boolean(activeBody?.refEmb && activeBody.refEmb.length > 0);

  const seqEntries = useMemo(
    () =>
      isPet
        ? sequenceIds
            .map((id) => ethogramById(id))
            .filter((e): e is EthogramEntry => Boolean(e && e.speciesId === creature))
        : [],
    [sequenceIds, creature, isPet],
  );

  if (!isPet) return null;

  const playEntry = (entry: EthogramEntry) => {
    const callId = `etho:${entry.id}`;
    if (live?.call === callId) {
      engine.stopCall();
      return;
    }
    const pitchScale = activeBody?.pitchScale ?? 1.0;
    const mod = modulateEthogramKeys(entry.keys, entry.speciesId, arousal, urgency, pitchScale);
    trackEvent("pet_ethogram_play", {
      ethogram_id: entry.id,
      species_id: entry.speciesId,
      scene: entry.scene,
      cloned: hasClonedVoice,
    });
    setPlayCount((n) => n + 1);
    playCustomCall({
      id: callId,
      keys: mod.keys,
      pitchRef: Math.round(entry.pitchRef * Math.max(0.55, Math.min(1.78, pitchScale))),
    });
  };

  const playSequence = () => {
    if (seqEntries.length === 0) return;
    if (live?.call === "etho:seq") {
      engine.stopCall();
      return;
    }
    const pitchScale = activeBody?.pitchScale ?? 1.0;
    const composed = composeEthogramSequence(seqEntries, arousal, urgency, pitchScale);
    trackEvent("pet_ethogram_sequence_play", {
      species_id: creature,
      count: seqEntries.length,
      cloned: hasClonedVoice,
    });
    setPlayCount((n) => n + 1);
    playCustomCall({
      id: "etho:seq",
      keys: composed.keys,
      pitchRef: composed.pitchRef,
    });
  };

  const addToSeq = (entry: EthogramEntry) => {
    setSequenceIds((prev) => {
      const sameSpecies = prev.filter((id) => ethogramById(id)?.speciesId === creature);
      if (sameSpecies.length >= 4) return sameSpecies;
      return [...sameSpecies, entry.id];
    });
  };

  return (
    <section className="st-card st-etho-card" aria-label={copy.title}>
      <div className="st-section-head">
        <div className="st-section-title-group">
          <h2 className="st-section-title">{copy.title}</h2>
        </div>
      </div>

      {hasClonedVoice && <p className="st-cc-diag">{copy.clonedActive}</p>}

      {/* Scene filter tabs */}
      <div className="st-sing-presets" role="tablist" aria-label={copy.title}>
        <button
          type="button"
          role="tab"
          aria-selected={scene === "all"}
          className={`st-sing-preset-chip${scene === "all" ? " active" : ""}`}
          onClick={() => setScene("all")}
        >
          <span>{copy.allScenes} ({allEntries.length})</span>
        </button>
        {ETHOGRAM_SCENES.map((sc) => {
          const count = allEntries.filter((e) => e.scene === sc.id).length;
          if (count === 0) return null;
          return (
            <button
              key={sc.id}
              type="button"
              role="tab"
              aria-selected={scene === sc.id}
              className={`st-sing-preset-chip${scene === sc.id ? " active" : ""}`}
              onClick={() => setScene(sc.id)}
            >
              <span aria-hidden="true">{sc.emoji}</span>
              <span>{sc.label[uiLang]}</span>
            </button>
          );
        })}
      </div>

      {/* Continuous Arousal & Urgency Modulators */}
      <div className="st-etho-sliders">
        <label className="st-sing-slider">
          <span className="st-sing-slider-lbl">
            <span>{copy.arousal}</span>
            <strong>{Math.round(arousal * 100)}%</strong>
          </span>
          <input
            className="st-slider"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={arousal}
            style={{ "--pct": `${Math.round(arousal * 100)}%` } as React.CSSProperties}
            onChange={(e) => setArousal(Number(e.target.value))}
          />
        </label>
        <label className="st-sing-slider">
          <span className="st-sing-slider-lbl">
            <span>{copy.urgency}</span>
            <strong>{Math.round(urgency * 100)}%</strong>
          </span>
          <input
            className="st-slider"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={urgency}
            style={{ "--pct": `${Math.round(urgency * 100)}%` } as React.CSSProperties}
            onChange={(e) => setUrgency(Number(e.target.value))}
          />
        </label>
      </div>

      {/* Expression Pad Grid */}
      <div className="st-etho-grid">
        {visibleEntries.map((entry) => {
          const playing = live?.call === `etho:${entry.id}`;
          return (
            <div key={entry.id} className={`st-etho-item${playing ? " playing" : ""}${entry.caution ? " caution" : ""}`}>
              <button
                type="button"
                className="st-etho-play"
                title={entry.caution ? copy.cautionTip : entry.acousticNote[uiLang]}
                onClick={() => playEntry(entry)}
              >
                <span className="st-etho-head">
                  <span aria-hidden="true">{entry.emoji}</span>
                  <span className="st-etho-name">{playing ? `⏹ ${copy.stop}` : entry.name[uiLang]}</span>
                </span>
              </button>
              <button
                type="button"
                className="st-etho-add"
                title={copy.composeHint}
                disabled={seqEntries.length >= 4}
                onClick={() => addToSeq(entry)}
              >
                +
              </button>
            </div>
          );
        })}
      </div>

      {/* Composable Pet Sentence Bar */}
      {seqEntries.length > 0 && (
        <div className="st-etho-seq-bar">
          <div className="st-etho-seq-chips">
            {seqEntries.map((e, i) => (
              <span key={`${e.id}-${i}`} className="st-etho-seq-pill">
                {e.emoji} {e.name[uiLang]}
              </span>
            ))}
          </div>
          <div className="st-etho-seq-actions">
            <button
              type="button"
              className={`st-call-btn st-sing-play-btn${live?.call === "etho:seq" ? " playing" : ""}`}
              onClick={playSequence}
            >
              {live?.call === "etho:seq" ? `⏹ ${copy.stop}` : `▶ ${copy.playSeq}`}
            </button>
            <button type="button" className="st-cc-mini-btn" onClick={() => setSequenceIds([])}>
              {copy.clearSeq}
            </button>
          </div>
        </div>
      )}

      {playCount >= 3 && !starDismissed && (
        <div
          className="st-duet-post-aha"
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 10 }}
        >
          <span style={{ fontSize: 12, opacity: 0.78 }}>{copy.peakNote}</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <a
              className="st-cc-mini-btn st-star-pill"
              href="https://github.com/babysor/UniThroat"
              target="_blank"
              rel="noreferrer"
              onClick={() => trackEvent("outbound_github_click", { surface: "ethogram_peak", plays: playCount })}
            >
              {copy.peakStar}
            </a>
            <button
              type="button"
              className="st-cc-mini-btn"
              aria-label={copy.dismiss}
              title={copy.dismiss}
              onClick={() => setStarDismissed(true)}
              style={{ padding: "2px 6px", opacity: 0.6 }}
            >
              ×
            </button>
          </span>
        </div>
      )}

    </section>
  );
}
