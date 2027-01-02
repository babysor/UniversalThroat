/**
 * Live Cross-Species Duet & Pet Dialogue Studio (`CreatureDuetStudio`).
 *
 * Runs two independent real-time Rust/WASM FDTD vocal tracts simultaneously (Voice A + Voice B)
 * so visitors can perform live Cat × Dog harmonies or interactive pet-to-pet dialogues directly
 * in the browser, automatically using any cloned pet vocal tract when active!
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { engine } from "../../audio/AudioEngine.ts";
import type { CreatureBodyProfile } from "../../wasm/types.ts";
import { breedById } from "../creatureBreeds.ts";
import {
  DUET_PARTNERS,
  DUET_PRESETS,
  buildDuetShareUrl,
  duetPartnerById,
  duetPresetById,
  parseDuetDeepLink,
  resolveDialogueCallId,
  totalBeatsDurationMs,
  type DuetModeId,
  type DuetPartnerOption,
} from "../creatureDuet.ts";
import { useUiLang, type UiLang } from "../i18n.ts";
import { useStore } from "../store.ts";
import { trackEvent } from "../analytics.ts";

const COPY: Record<
  UiLang,
  {
    title: string;
    play: string;
    stop: string;
    share: string;
    copied: string;
    leadLabel: string;
    partnerLabel: string;
    clonedTag: string;
    postPlayStar: string;
    deepLinkCta: (a: string, b: string, song: string) => string;
    hint: string;
  }
> = {
  zh: {
    title: "🐱×🐶 跨物种合唱 & 宠物对话",
    play: "开始合奏",
    stop: "停止",
    share: "分享合唱",
    copied: "已复制",
    leadLabel: "声道 A（主唱）",
    partnerLabel: "声道 B（搭档）",
    clonedTag: "✨ 已自动代入你的克隆声道",
    postPlayStar: "★ 好玩？顺手给开源仓库点个 Star",
    deepLinkCta: (a, b, song) => `▶ 点此立即试听：${a} × ${b} · ${song}`,
    hint: "两副独立 FDTD 物理喉咙实时双声部合成 · 克隆自家猫狗后会自动代入合奏",
  },
  en: {
    title: "🐱×🐶 Cross-Species Duet & Pet Dialogue",
    play: "Play Duet",
    stop: "Stop",
    share: "Share Duet",
    copied: "Copied",
    leadLabel: "Throat A (Lead)",
    partnerLabel: "Throat B (Partner)",
    clonedTag: "✨ Using your cloned pet throat",
    postPlayStar: "★ Enjoyed the live duet? Star on GitHub",
    deepLinkCta: (a, b, song) => `▶ Tap to Play Live: ${a} × ${b} · ${song}`,
    hint: "Two independent live FDTD vocal tracts in parallel · automatically uses your cloned pet if loaded",
  },
  ja: {
    title: "🐱×🐶 異種デュエット & ペット会話",
    play: "デュエット再生",
    stop: "停止",
    share: "共有リンク",
    copied: "コピー済",
    leadLabel: "声道 A（主旋律）",
    partnerLabel: "声道 B（パートナー）",
    clonedTag: "✨ クローン済みの個体声道を使用中",
    postPlayStar: "★ 気に入ったら GitHub で Star を応援",
    deepLinkCta: (a, b, song) => `▶ タップして再生：${a} × ${b} · ${song}`,
    hint: "2つの独立した物理声道エンジンでリアルタイム二重唱・会話（クローン済みペットを自動反映）",
  },
};

function bodyForPartner(
  partner: DuetPartnerOption,
  savedBodies: Record<string, CreatureBodyProfile | null>,
): { body: CreatureBodyProfile | null; usedClone: boolean } {
  // If the user has an individual cloned body (with refEmb) for this species, honor it!
  const active = savedBodies[partner.speciesId];
  if (active && Array.isArray(active.refEmb) && active.refEmb.length > 0) {
    return { body: active, usedClone: true };
  }
  const breed = partner.breedId ? breedById(partner.breedId) : undefined;
  if (breed) {
    return {
      body: {
        ...breed.body,
        eqGainsDb: [...breed.body.eqGainsDb] as [number, number, number, number, number, number],
      },
      usedClone: false,
    };
  }
  return { body: null, usedClone: false };
}

export function CreatureDuetStudio() {
  const uiLang = useUiLang();
  const copy = COPY[uiLang];
  const setCreature = useStore((s) => s.setCreature);
  const creatureBodies = useStore((s) => s.creatureBodies);

  const initialDeep = useMemo(
    () => (typeof window !== "undefined" ? parseDuetDeepLink(window.location.search) : null),
    [],
  );

  const [presetId, setPresetId] = useState<DuetModeId>(initialDeep?.presetId ?? (uiLang === "zh" ? "newyear" : "ode"));
  const [p1Id, setP1Id] = useState<string>(initialDeep?.p1 ?? "cat_tabby");
  const [p2Id, setP2Id] = useState<string>(initialDeep?.p2 ?? "dog_corgi");
  const [playing, setPlaying] = useState(false);
  const [hasPlayed, setHasPlayed] = useState(false);
  const [activeTurnIdx, setActiveTurnIdx] = useState<number | null>(null);
  const [pendingDeepLink, setPendingDeepLink] = useState(Boolean(initialDeep));
  const [copied, setCopied] = useState(false);
  const endTimerRef = useRef<number | null>(null);
  const runIdRef = useRef(0);
  const playingRef = useRef(false);

  const preset = duetPresetById(presetId) ?? DUET_PRESETS[0];
  const p1 = duetPartnerById(p1Id) ?? DUET_PARTNERS[0];
  const p2 = duetPartnerById(p2Id) ?? DUET_PARTNERS[4];

  const resolved1 = useMemo(() => bodyForPartner(p1, creatureBodies), [p1, creatureBodies]);
  const resolved2 = useMemo(() => bodyForPartner(p2, creatureBodies), [p2, creatureBodies]);
  const hasClonedPet = resolved1.usedClone || resolved2.usedClone;

  const stopDuet = () => {
    runIdRef.current += 1;
    if (endTimerRef.current !== null) {
      window.clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
    }
    playingRef.current = false;
    engine.stopCall();
    setPlaying(false);
    setActiveTurnIdx(null);
  };

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      if (endTimerRef.current !== null) window.clearTimeout(endTimerRef.current);
      if (playingRef.current) {
        playingRef.current = false;
        engine.stopCall();
      }
    };
  }, []);

  const startDuet = async (targetPresetId: DuetModeId = presetId) => {
    const chosen = duetPresetById(targetPresetId) ?? preset;
    stopDuet();
    const myRun = ++runIdRef.current;
    playingRef.current = true;
    setPendingDeepLink(false);
    setPlaying(true);
    setHasPlayed(true);
    setCreature(p1.speciesId);
    trackEvent("pet_duet_play", {
      preset_id: chosen.id,
      lead_species: p1.speciesId,
      partner_species: p2.speciesId,
      cloned: hasClonedPet,
    });

    await useStore.getState().start();
    if (runIdRef.current !== myRun) return;

    if (chosen.kind === "dialogue" && chosen.turns) {
      const turns = chosen.turns.map((t) => ({
        who: t.who,
        atMs: t.atMs,
        durMs: t.durMs,
        callId: resolveDialogueCallId(t.who === 0 ? p1.speciesId : p2.speciesId, t.callId),
      }));
      await engine.playCreatureDialogue({
        lead: { speciesId: p1.speciesId, body: resolved1.body },
        partner: { speciesId: p2.speciesId, body: resolved2.body },
        turns,
        onTurn: (idx) => {
          if (runIdRef.current === myRun) setActiveTurnIdx(idx);
        },
        onDone: () => {
          if (runIdRef.current === myRun) {
            playingRef.current = false;
            setPlaying(false);
            setActiveTurnIdx(null);
          }
        },
      });
      if (runIdRef.current !== myRun) engine.stopCall();
      return;
    }

    if (chosen.leadNotes && chosen.partnerNotes) {
      await engine.playCreatureDuet({
        lead: {
          speciesId: p1.speciesId,
          body: resolved1.body,
          notes: chosen.leadNotes,
          style: p1.speciesId === "wolf" ? (p1.dogStyle ?? 1) : 0,
        },
        partner: {
          speciesId: p2.speciesId,
          body: resolved2.body,
          notes: chosen.partnerNotes,
          style: p2.speciesId === "wolf" ? (p2.dogStyle ?? 1) : 0,
        },
        bpm: chosen.bpm,
      });
      if (runIdRef.current !== myRun) {
        engine.stopCall();
        return;
      }
      const totalMs = Math.max(
        totalBeatsDurationMs(chosen.leadNotes, chosen.bpm),
        totalBeatsDurationMs(chosen.partnerNotes, chosen.bpm),
      );
      endTimerRef.current = window.setTimeout(() => {
        endTimerRef.current = null;
        if (runIdRef.current === myRun) {
          playingRef.current = false;
          setPlaying(false);
        }
      }, totalMs);
    }
  };

  const handleCopyShare = () => {
    const shareUrl = buildDuetShareUrl(window.location.href, presetId, p1.id, p2.id, uiLang);
    try {
      window.history.replaceState(null, "", shareUrl);
    } catch {
      // ignore
    }
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(shareUrl).catch(() => {});
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const activeTurn =
    playing && preset.kind === "dialogue" && activeTurnIdx !== null ? preset.turns?.[activeTurnIdx] ?? null : null;

  return (
    <section className="st-card st-duet-card" aria-label={copy.title}>
      <div className="st-section-head">
        <div className="st-section-title-group">
          <h2 className="st-section-title">{copy.title}</h2>
        </div>
        <div className="st-sing-head-actions">
          <button type="button" className="st-chip" onClick={handleCopyShare}>
            {copied ? `✓ ${copy.copied}` : `🔗 ${copy.share}`}
          </button>
          <button
            type="button"
            className={`st-call-btn st-sing-play-btn${playing ? " playing" : ""}`}
            onClick={() => (playing ? stopDuet() : void startDuet())}
          >
            {playing ? `⏹ ${copy.stop}` : `▶ ${copy.play}`}
          </button>
        </div>
      </div>

      {pendingDeepLink && !playing && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="st-sing-deeplink-cta"
            style={{ flex: "1 1 auto" }}
            onClick={() => void startDuet()}
          >
            {copy.deepLinkCta(`${p1.emoji} ${p1.name[uiLang]}`, `${p2.emoji} ${p2.name[uiLang]}`, preset.name[uiLang])}
          </button>
          <a
            className="st-chip"
            href="https://github.com/babysor/UniThroat"
            target="_blank"
            rel="noreferrer"
            style={{ textDecoration: "none", whiteSpace: "nowrap" }}
            onClick={() => trackEvent("outbound_github_click", { surface: "duet_banner" })}
          >
            {uiLang === "zh" ? "★ 点 Star" : "★ GitHub"}
          </a>
        </div>
      )}

      {/* Mode chips: Jingle Bells Duet / Ode to Joy Duet / Pet Dialogue */}
      <div className="st-sing-presets" role="group" aria-label={copy.title}>
        {DUET_PRESETS.map((pr) => (
          <button
            key={pr.id}
            type="button"
            className={`st-sing-preset-chip${presetId === pr.id ? " active" : ""}`}
            aria-pressed={presetId === pr.id}
            onClick={() => {
              setPresetId(pr.id);
              void startDuet(pr.id);
            }}
          >
            <span aria-hidden="true">{pr.emoji}</span>
            <span>{pr.name[uiLang]}</span>
          </button>
        ))}
      </div>

      {/* Partner selectors: Throat A × Throat B */}
      <div className="st-duet-pair-row">
        <label className="st-duet-sel-wrap">
          <span className="st-duet-sel-lbl">{copy.leadLabel}</span>
          <select
            className="st-cc-curve-sel st-duet-sel"
            value={p1.id}
            onChange={(e) => {
              setP1Id(e.target.value);
              if (playing) stopDuet();
            }}
          >
            {DUET_PARTNERS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.emoji} {opt.name[uiLang]}
              </option>
            ))}
          </select>
        </label>
        <span className="st-duet-x" aria-hidden="true">
          ×
        </span>
        <label className="st-duet-sel-wrap">
          <span className="st-duet-sel-lbl">{copy.partnerLabel}</span>
          <select
            className="st-cc-curve-sel st-duet-sel"
            value={p2.id}
            onChange={(e) => {
              setP2Id(e.target.value);
              if (playing) stopDuet();
            }}
          >
            {DUET_PARTNERS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.emoji} {opt.name[uiLang]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Live dialogue speech bubble strip when Pet Dialogue plays */}
      {activeTurn && (
        <div className={`st-duet-bubble ${activeTurn.who === 0 ? "left" : "right"}`}>
          <span className="st-duet-bubble-who">
            {activeTurn.who === 0 ? `${p1.emoji} ${p1.name[uiLang]}` : `${p2.emoji} ${p2.name[uiLang]}`}
          </span>
          <span className="st-duet-bubble-txt">{activeTurn.bubble[uiLang]}</span>
        </div>
      )}

      {hasClonedPet && <p className="st-cc-diag">{copy.clonedTag}</p>}
      {hasPlayed && (
        <div className="st-duet-post-aha">
          <a
            className="st-cc-mini-btn st-star-pill"
            href="https://github.com/babysor/UniThroat"
            target="_blank"
            rel="noreferrer"
            onClick={() => trackEvent("outbound_github_click", { surface: "duet_post_aha" })}
          >
            {copy.postPlayStar}
          </a>
        </div>
      )}
      <p className="st-cc-hint">{preset.subtitle[uiLang]} · {copy.hint}</p>
    </section>
  );
}
