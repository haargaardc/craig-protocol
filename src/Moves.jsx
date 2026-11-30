import React, { useState, useEffect, useRef } from "react";
import { C } from "./theme.js";

// =====================================================================
// MOVES — a personal exercise library built from videos you saved from
// trainers' posts. A saved video is imported from Photos, sliced into
// one clip per exercise, and each clip can be dropped into the A/B/C
// days or into your own workouts. The loop player repeats one clip
// until you press NEXT.
//
// Clip details (name, category, reps, cut points, source link) live in
// the normal app state. The video files are far too big for
// localStorage, so they go into IndexedDB on this device only.
// =====================================================================

// ---------- Video files (IndexedDB) ----------
const DB = "craig-media";
const STORE = "videos";
const openDb = () =>
  new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
const withStore = async (mode, fn) => {
  const db = await openDb();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); res(req && req.result); };
    t.onerror = t.onabort = () => { db.close(); rej(t.error || new Error("storage failed")); };
  });
};
const putVideo = (id, file) =>
  withStore("readwrite", (s) => s.put({ id, blob: file, type: file.type, size: file.size, added: Date.now() }));
const getVideo = (id) => withStore("readonly", (s) => s.get(id));
const delVideo = (id) => withStore("readwrite", (s) => s.delete(id));

// Load a stored video as an object URL. status: "loading" | "ok" | "missing"
function useVideoUrl(videoId) {
  const [v, setV] = useState({ url: null, status: videoId ? "loading" : "missing" });
  useEffect(() => {
    if (!videoId) { setV({ url: null, status: "missing" }); return; }
    let url = null, dead = false;
    setV({ url: null, status: "loading" });
    getVideo(videoId)
      .then((rec) => {
        if (dead) return;
        if (!rec || !rec.blob) { setV({ url: null, status: "missing" }); return; }
        url = URL.createObjectURL(rec.blob);
        setV({ url, status: "ok" });
      })
      .catch(() => !dead && setV({ url: null, status: "missing" }));
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [videoId]);
  return v;
}

// ---------- Videos added from the computer ----------
// Any video file dropped into src/moves/ is published with the app, so it
// shows up on every device (and is publicly downloadable). Clips cut from
// one of these store the file name in `clip.file` instead of a `videoId`.
const SHARED_URLS = import.meta.glob("./moves/*.{mp4,m4v,mov,webm,MP4,M4V,MOV,WEBM}", { eager: true, query: "?url", import: "default" });
const SHARED = Object.keys(SHARED_URLS)
  .map((k) => ({ file: k.replace("./moves/", ""), url: SHARED_URLS[k] }))
  .sort((x, y) => x.file.localeCompare(y.file));
const sharedUrl = (file) => { const f = SHARED.find((x) => x.file === file); return f ? f.url : null; };
const prettyFile = (file) => file.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");

// The playable video for a clip: a shared file if it has one, otherwise
// the copy stored on this device.
function useClipVideo(clip) {
  const shared = clip && clip.file ? sharedUrl(clip.file) : null;
  const local = useVideoUrl(!shared && clip ? clip.videoId : null);
  return shared ? { url: shared, status: "ok" } : local;
}

// ---------- Helpers ----------
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const fmtT = (s) => {
  if (s == null || isNaN(s)) return "–:––";
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
};
const DEFAULT_CATS = ["Mobility", "Core", "Upper body", "Lower body", "Kettlebell", "TRX", "Conditioning", "Physio / rehab"];
const allCats = (clips) => [...new Set([...DEFAULT_CATS, ...clips.map((c) => c.category).filter(Boolean)])];
// Body areas a move helps with — used to pick moves by what needs attention today.
export const AREAS = ["Neck", "Shoulders", "Upper back", "Lower back", "Hips", "Knees", "Ankles & feet", "Wrists & elbows", "Core", "Full body"];
const hostOf = (link) => {
  try { return new URL(link).hostname.replace(/^www\./, ""); } catch { return "post"; }
};
const safeLink = (link) => {
  const l = (link || "").trim();
  if (!l) return "";
  return /^https?:\/\//i.test(l) ? l : "https://" + l;
};

// ---------- Ready-made moves from the computer's video files ----------
// A file named like "04_pelvic-tilt_2_kneeling-tabletop-bridge.mp4" is one
// exercise already: set number, set name, order within the set, move name.
// Each new file becomes a move that loops the whole video, and each set of
// two or more becomes a workout. A file is only ever added once, so a move
// you delete stays deleted.
const words = (t) => {
  const w = t.replace(/[-_]+/g, " ").replace(/(\d) (\d)/g, "$1/$2").trim();
  return (w.charAt(0).toUpperCase() + w.slice(1)).replace(/^Kb\b/, "KB");
};
const parseFile = (file) => {
  const base = file.replace(/\.[^.]+$/, "");
  const m = base.match(/^(\d+)_([^_]+)_(?:(\d+)_)?(.+)$/);
  if (!m) return { set: null, group: "", order: 1, name: words(base) };
  return { set: m[1] + "_" + m[2], group: words(m[2]), order: Number(m[3] || 1), name: words(m[4]) };
};
const guessCategory = (file) => {
  const f = file.toLowerCase();
  if (/lower-back/.test(f)) return "Physio / rehab";
  if (/(^|_)kb-|kettlebell/.test(f)) return "Kettlebell";
  return "Mobility";
};
const guessAreas = (file) => {
  const f = file.toLowerCase();
  const out = [];
  if (/lower-back|hyper/.test(f)) out.push("Lower back");
  if (/hip|pelvic|90-90|adductor|frog|lunge|glute|couch|desk-mobility/.test(f)) out.push("Hips");
  if (/abs|core|oblique|woodchop|sit-up|knee-raise/.test(f)) out.push("Core");
  if (/halo|overhead|pullover/.test(f)) out.push("Shoulders");
  if (/swing|emom|50-reps/.test(f) && !out.length) out.push("Full body");
  return out;
};
const seedSharedMoves = (s) => {
  const done = s.seededFiles || [];
  const clips = s.clips || [];
  const fresh = SHARED.filter((f) => !done.includes(f.file) && !clips.some((c) => c.file === f.file));
  if (!fresh.length) return null;
  const made = fresh.map((f, i) => ({
    p: parseFile(f.file),
    clip: {
      id: uid() + i, name: parseFile(f.file).name, category: guessCategory(f.file), dose: "", cue: "", areas: guessAreas(f.file),
      link: "", videoId: null, file: f.file, start: 0, end: null, added: Date.now(),
    },
  }));
  const sets = {};
  made.forEach(({ p, clip }) => {
    if (!p.set) return;
    if (!sets[p.set]) sets[p.set] = { name: p.group, items: [] };
    sets[p.set].items.push({ order: p.order, id: clip.id });
  });
  const newWorkouts = Object.keys(sets).sort().map((k) => sets[k]).filter((g) => g.items.length > 1)
    .map((g, i) => ({ id: uid() + "w" + i, name: g.name, items: g.items.sort((x, y) => x.order - y.order).map((x) => x.id) }));
  return {
    ...s,
    clips: [...clips, ...made.map((m) => m.clip)],
    workouts: [...(s.workouts || []), ...newWorkouts],
    seededFiles: [...new Set([...done, ...SHARED.map((f) => f.file)])],
  };
};

// A library clip in the same shape as a built-in exercise.
export const clipToExercise = (c, dose) => ({
  id: "clip-" + c.id, name: c.name, dose: dose || c.dose || "", cue: c.cue || "", video: c.link || null, clip: c,
});

// The exercises for a rotation day: your edited list if you changed it,
// otherwise the built-in one.
export const resolveDay = (state, dayKey, DAYS) => {
  const base = DAYS[dayKey].exercises;
  const plan = state.dayPlan && state.dayPlan[dayKey];
  if (!plan) return base;
  const clips = state.clips || [];
  const out = plan
    .map((r) => {
      if (r.t === "b") return base.find((e) => e.id === r.id);
      const c = clips.find((x) => x.id === r.id);
      return c ? clipToExercise(c) : null;
    })
    .filter(Boolean);
  return out.length ? out : base;
};

const H = { fontFamily: "'Barlow Condensed'", fontWeight: 700 };
const panel = { background: C.panel, border: `1px solid ${C.line}` };
const field = { background: C.deep, border: `1px solid ${C.line}`, color: C.foam };
const stop = (e) => e.stopPropagation(); // keep swipes inside overlays from switching tabs

// ---------- Tap-to-toggle body-area chips ----------
function AreaChips({ value = [], onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {AREAS.map((a) => {
        const on = value.includes(a);
        return (
          <button key={a} type="button" onClick={() => onChange(on ? value.filter((x) => x !== a) : [...value, a])}
            className="text-xs px-3 py-1.5 rounded-full"
            style={{ background: on ? C.sea : "transparent", color: on ? C.deep : C.mist, border: `1px solid ${on ? C.sea : C.line}`, fontWeight: on ? 600 : 400 }}>
            {a}
          </button>
        );
      })}
    </div>
  );
}

// ---------- A video that repeats one slice of itself ----------
function SegmentVideo({ src, start = 0, end = null, muted = true, style }) {
  const ref = useRef(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.muted = muted;
  }, [muted]);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    let raf;
    setPaused(false);
    const begin = () => {
      try { v.currentTime = start || 0; } catch {}
      v.play().catch(() => {});
    };
    const tick = () => {
      if (end != null && v.currentTime >= end) v.currentTime = start || 0;
      else if (v.currentTime < (start || 0) - 0.3) v.currentTime = start || 0;
      raf = requestAnimationFrame(tick);
    };
    if (v.readyState >= 1) begin();
    else v.addEventListener("loadedmetadata", begin, { once: true });
    v.addEventListener("ended", begin);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener("ended", begin);
      v.removeEventListener("loadedmetadata", begin);
    };
  }, [src, start, end]);
  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) { v.play().catch(() => {}); setPaused(false); } else { v.pause(); setPaused(true); }
  };
  return (
    <div className="relative w-full h-full" onClick={toggle}>
      <video ref={ref} src={src} muted playsInline autoPlay preload="auto"
        style={{ width: "100%", height: "100%", objectFit: "contain", background: "#000", ...style }} />
      {paused && (
        <div className="absolute inset-0 flex items-center justify-center text-5xl" style={{ color: C.foam, background: "rgba(0,0,0,0.35)" }}>▶</div>
      )}
    </div>
  );
}

// =====================================================================
// LOOP PLAYER — one exercise at a time, repeating until NEXT.
// items: [{ id, name, dose, cue, video (link), clip? }]
// =====================================================================
export function LoopPlayer({ title, items, startIndex = 0, illus = {}, onClose, onFinish, finishLabel = "FINISH" }) {
  const [i, setI] = useState(Math.min(startIndex, items.length - 1));
  const [round, setRound] = useState(1);
  const [muted, setMuted] = useState(true);
  const ex = items[i];
  const clip = ex.clip || null;
  const vid = useClipVideo(clip);

  // Keep the screen awake while training (where the browser supports it).
  useEffect(() => {
    let lock = null, dead = false;
    const ask = () => {
      if (!navigator.wakeLock || document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then((l) => { if (dead) l.release(); else lock = l; }).catch(() => {});
    };
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => { dead = true; document.removeEventListener("visibilitychange", ask); if (lock) lock.release().catch(() => {}); };
  }, []);

  const next = () => {
    if (i < items.length - 1) setI(i + 1);
    else { setI(0); setRound(round + 1); }
  };
  const back = () => {
    if (i > 0) setI(i - 1);
    else if (round > 1) { setI(items.length - 1); setRound(round - 1); }
  };
  const link = clip ? clip.link : ex.video;
  const last = i === items.length - 1;

  return (
    <div className="fixed inset-0 z-50 flex flex-col" style={{ background: C.deep, color: C.foam }}
      onTouchStart={stop} onTouchEnd={stop}>
      <div className="flex items-center justify-between px-4 pb-2" style={{ paddingTop: "calc(env(safe-area-inset-top) + 10px)" }}>
        <div>
          <div className="text-[10px] tracking-[0.25em]" style={{ color: C.mist }}>{(title || "WORKOUT").toUpperCase()}</div>
          <div className="text-sm" style={{ color: C.sand }}>
            {items.length > 1 ? `Round ${round} · ${i + 1} of ${items.length}` : "On loop"}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {vid.status === "ok" && (
            <button onClick={() => setMuted(!muted)} className="w-10 h-10 rounded-full text-base" style={{ border: `1px solid ${C.line}`, color: C.mist }}
              aria-label={muted ? "Sound on" : "Sound off"}>{muted ? "🔇" : "🔊"}</button>
          )}
          <button onClick={onClose} className="w-10 h-10 rounded-full text-lg" style={{ border: `1px solid ${C.line}`, color: C.mist }} aria-label="Close">✕</button>
        </div>
      </div>

      {/* progress pips */}
      {items.length > 1 && (
        <div className="flex gap-1 px-4 pb-2">
          {items.map((_, k) => (
            <div key={k} className="flex-1 h-1 rounded-full" style={{ background: k === i ? C.sea : k < i ? C.mist : C.line }} />
          ))}
        </div>
      )}

      <div className="flex-1 min-h-0 mx-4 rounded-2xl overflow-hidden flex items-center justify-center" style={{ background: "#000", border: `1px solid ${C.line}` }}>
        {vid.status === "ok" ? (
          <SegmentVideo key={ex.id + i} src={vid.url} start={clip.start} end={clip.end} muted={muted} />
        ) : vid.status === "loading" && clip && clip.videoId ? (
          <div className="text-xs tracking-widest" style={{ color: C.mist }}>LOADING…</div>
        ) : illus[ex.id] ? (
          <div className="w-full px-8">{illus[ex.id]}</div>
        ) : (
          <div className="text-center px-6">
            <div className="text-sm mb-3" style={{ color: C.mist }}>
              {clip && clip.file ? "This video is no longer in the app." : clip && clip.videoId ? "The video for this move isn't on this device." : "No video saved for this move."}
            </div>
            {link && (
              <a href={link} target="_blank" rel="noreferrer" className="inline-block text-xs tracking-[0.15em] px-4 py-3 rounded-lg"
                style={{ border: `1px solid ${C.sea}`, color: C.sea, fontWeight: 600 }}>▶ OPEN THE POST ↗</a>
            )}
          </div>
        )}
      </div>

      <div className="px-5 pt-3 text-center">
        <div className="text-3xl leading-tight" style={H}>{ex.name.toUpperCase()}</div>
        {ex.dose && <div className="text-5xl leading-none mt-1" style={{ ...H, color: C.sea }}>{ex.dose}</div>}
        {ex.cue && <p className="text-sm mt-2 leading-snug" style={{ color: C.mist }}>{ex.cue}</p>}
        {clip && clip.link && vid.status === "ok" && (
          <a href={clip.link} target="_blank" rel="noreferrer" className="inline-block text-[11px] mt-1" style={{ color: C.mist, textDecoration: "underline" }}>
            Source: {hostOf(clip.link)} ↗
          </a>
        )}
      </div>

      <div className="flex gap-2 px-4 pt-3" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 14px)" }}>
        {items.length > 1 && (
          <button onClick={back} disabled={i === 0 && round === 1} className="px-5 rounded-2xl text-sm"
            style={{ border: `1px solid ${C.line}`, color: i === 0 && round === 1 ? C.line : C.mist }}>◀</button>
        )}
        {items.length > 1 && (
          <button onClick={next} className="flex-1 py-5 rounded-2xl text-2xl tracking-[0.2em]" style={{ ...H, background: C.sea, color: C.deep }}>
            {last ? "NEXT ROUND ↻" : "NEXT ▶"}
          </button>
        )}
        <button onClick={onFinish || onClose} className={items.length > 1 ? "px-4 rounded-2xl text-sm font-semibold" : "flex-1 py-5 rounded-2xl text-2xl tracking-[0.2em]"}
          style={items.length > 1 ? { border: `1px solid ${C.sand}`, color: C.sand } : { ...H, background: C.sea, color: C.deep }}>
          {items.length > 1 ? finishLabel : "DONE"}
        </button>
      </div>
    </div>
  );
}

// =====================================================================
// IMPORTER — pick a saved video, mark start/end for each exercise.
// =====================================================================
function Importer({ clips, onAdd, onClose }) {
  const [link, setLink] = useState("");
  const [video, setVideo] = useState(null); // { id, url, name }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(null);
  const [now, setNow] = useState(0);
  const [dur, setDur] = useState(0);
  const [preview, setPreview] = useState(false);
  const [form, setForm] = useState({ name: "", category: DEFAULT_CATS[0], newCat: "", dose: "", cue: "", areas: [] });
  const [added, setAdded] = useState([]);
  const vref = useRef(null);
  const fileRef = useRef(null);
  const addedRef = useRef(0);
  const videoRef = useRef(null);
  videoRef.current = video;

  // Leaving without saving a single clip from a video: don't keep the file.
  useEffect(() => () => {
    const v = videoRef.current;
    if (v && !v.shared) { URL.revokeObjectURL(v.url); if (!addedRef.current) delVideo(v.id).catch(() => {}); }
  }, []);

  // Preview: repeat the marked slice.
  useEffect(() => {
    const v = vref.current;
    if (!v || !preview) return;
    let raf;
    v.currentTime = start;
    v.play().catch(() => {});
    const tick = () => {
      if (end != null && v.currentTime >= end) v.currentTime = start;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); v.pause(); };
  }, [preview, start, end]);

  const pick = async (file) => {
    setErr(null); setBusy(true);
    try {
      const id = uid();
      await putVideo(id, file);
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      setVideo({ id, url: URL.createObjectURL(file), name: file.name });
      setStart(0); setEnd(null);
    } catch (e) {
      console.error(e);
      setErr("Couldn't store that video on this device — it may be too large, or storage is full. Try a shorter clip.");
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  const pickShared = (f) => {
    setErr(null); setPreview(false);
    setVideo({ id: null, shared: true, file: f.file, url: f.url, name: f.file });
    setStart(0); setEnd(null); setNow(0);
  };

  const nudge = (which, d) => {
    setPreview(false);
    const clamp = (x) => Math.max(0, Math.min(dur || x, Math.round(x * 10) / 10));
    if (which === "start") { const s = clamp(start + d); setStart(s); if (vref.current) vref.current.currentTime = s; }
    else { const e = clamp((end == null ? dur : end) + d); setEnd(e); if (vref.current) vref.current.currentTime = e; }
  };

  const category = form.category === "__new" ? form.newCat.trim() : form.category;
  const sliceOk = !video || (end != null && end - start >= 0.5);
  const canSave = form.name.trim() && category && (video ? sliceOk : link.trim());

  const saveClip = () => {
    if (!canSave) return;
    const clip = {
      id: uid(), name: form.name.trim(), category, dose: form.dose.trim(), cue: form.cue.trim(), areas: form.areas || [],
      link: safeLink(link), videoId: video && !video.shared ? video.id : null, file: video && video.shared ? video.file : null,
      start: video ? start : 0, end: video ? end : null, added: Date.now(),
    };
    onAdd(clip);
    addedRef.current += 1;
    setAdded([...added, clip]);
    setPreview(false);
    setForm({ ...form, name: "", dose: "", cue: "", category: category, newCat: "" });
    if (video) {
      // Next exercise usually starts where this one ended.
      setStart(end); setEnd(null);
      if (vref.current) { vref.current.currentTime = end; }
    } else {
      setLink("");
    }
  };

  const cats = allCats(clips);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto" style={{ background: C.deep, color: C.foam }} onTouchStart={stop} onTouchEnd={stop}>
      <div className="px-4 pb-10 space-y-4" style={{ maxWidth: 640, margin: "0 auto", paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}>
        <div className="flex items-center justify-between py-1">
          <h2 className="text-2xl" style={H}>ADD FROM A POST</h2>
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-semibold" style={{ background: C.sea, color: C.deep }}>Done</button>
        </div>

        <section className="rounded-2xl p-5 space-y-3" style={panel}>
          <div className="text-[10px] tracking-[0.25em]" style={{ color: C.mist }}>1 · WHERE IT'S FROM</div>
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste the Instagram / Facebook post link"
            inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            className="w-full px-4 py-3 rounded-xl text-sm outline-none" style={field} />
          <p className="text-xs leading-relaxed" style={{ color: C.mist }}>
            The link is kept with each exercise so you can always go back to the trainer's post. To slice and loop the video, save or
            screen-record the post to Photos first, then pick it below. Videos stay on this phone only.
          </p>
          <input ref={fileRef} type="file" accept="video/*" className="hidden"
            onChange={(e) => e.target.files && e.target.files[0] && pick(e.target.files[0])} />
          {!video && (
            <button onClick={() => fileRef.current && fileRef.current.click()} disabled={busy}
              className="w-full py-3 rounded-xl text-sm font-semibold" style={{ background: busy ? C.line : C.sand, color: busy ? C.mist : C.deep }}>
              {busy ? "Storing video…" : "🎞 Pick the saved video"}
            </button>
          )}
          {err && <p className="text-xs" style={{ color: C.alert }}>{err}</p>}
          {SHARED.length > 0 && (!video || video.shared) && (
            <div className="pt-1">
              <div className="text-[10px] tracking-[0.25em] mb-2" style={{ color: C.mist }}>OR PICK ONE ADDED FROM YOUR COMPUTER</div>
              <div className="space-y-1.5">
                {SHARED.map((f) => {
                  const n = clips.filter((x) => x.file === f.file).length;
                  const on = video && video.file === f.file;
                  return (
                    <button key={f.file} onClick={() => pickShared(f)}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm text-left"
                      style={{ background: C.deep, border: `1px solid ${on ? C.sea : C.line}`, color: C.foam }}>
                      <span className="truncate pr-2">🎞 {prettyFile(f.file)}</span>
                      <span className="shrink-0 text-xs" style={{ color: on ? C.sea : n ? C.sand : C.mist }}>{on ? "open" : n ? `${n} move${n > 1 ? "s" : ""}` : "not sliced"}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {video && (
          <section className="rounded-2xl p-5 space-y-3" style={panel}>
            <div className="text-[10px] tracking-[0.25em]" style={{ color: C.mist }}>2 · MARK ONE EXERCISE</div>
            <div className="rounded-xl overflow-hidden" style={{ background: "#000" }}>
              <video key={video.url} ref={vref} src={video.url} playsInline muted controls={!preview} preload="auto"
                onLoadedMetadata={(e) => setDur(e.target.duration || 0)}
                onTimeUpdate={(e) => setNow(e.target.currentTime)}
                style={{ width: "100%", maxHeight: "46vh", objectFit: "contain", background: "#000" }} />
            </div>
            <div className="text-xs text-center" style={{ color: C.mist }}>
              Scrub to the first rep, tap START. Scrub to the end of a clean rep, tap END. · now {fmtT(now)} / {fmtT(dur)}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[["start", "START", start], ["end", "END", end]].map(([k, label, val]) => (
                <div key={k} className="rounded-xl p-2" style={{ background: C.deep, border: `1px solid ${C.line}` }}>
                  <button onClick={() => { setPreview(false); const tNow = vref.current ? vref.current.currentTime : 0; k === "start" ? setStart(Math.round(tNow * 10) / 10) : setEnd(Math.round(tNow * 10) / 10); }}
                    className="w-full py-2.5 rounded-lg text-sm font-semibold" style={{ background: k === "start" ? C.sea : C.sand, color: C.deep }}>
                    SET {label}
                  </button>
                  <div className="flex items-center justify-between mt-2">
                    <button onClick={() => nudge(k, -0.1)} className="w-9 h-8 rounded-lg text-sm" style={{ border: `1px solid ${C.line}`, color: C.mist }}>−</button>
                    <span className="text-lg" style={{ ...H, color: val == null ? C.mist : C.foam }}>{fmtT(val)}</span>
                    <button onClick={() => nudge(k, 0.1)} className="w-9 h-8 rounded-lg text-sm" style={{ border: `1px solid ${C.line}`, color: C.mist }}>+</button>
                  </div>
                </div>
              ))}
            </div>
            {end != null && !sliceOk && <p className="text-xs" style={{ color: C.alert }}>END has to come after START.</p>}
            <button onClick={() => setPreview(!preview)} disabled={end == null || !sliceOk}
              className="w-full py-2.5 rounded-xl text-sm" style={{ border: `1px solid ${end == null || !sliceOk ? C.line : C.sea}`, color: end == null || !sliceOk ? C.line : C.sea }}>
              {preview ? "■ Stop preview" : "↻ Preview the loop"}
            </button>
          </section>
        )}

        <section className="rounded-2xl p-5 space-y-3" style={panel}>
          <div className="text-[10px] tracking-[0.25em]" style={{ color: C.mist }}>{video ? "3 · NAME IT" : "2 · NAME IT"}</div>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Exercise name (e.g. 90/90 hip switch)"
            className="w-full px-4 py-3 rounded-xl text-sm outline-none" style={field} />
          <div className="flex gap-2">
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="flex-1 px-3 py-3 rounded-xl text-sm outline-none" style={field}>
              {cats.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="__new">＋ New category…</option>
            </select>
            <input value={form.dose} onChange={(e) => setForm({ ...form, dose: e.target.value })} placeholder="15 reps"
              className="w-28 px-3 py-3 rounded-xl text-sm outline-none" style={field} />
          </div>
          {form.category === "__new" && (
            <input value={form.newCat} onChange={(e) => setForm({ ...form, newCat: e.target.value })} placeholder="New category name"
              className="w-full px-4 py-3 rounded-xl text-sm outline-none" style={field} />
          )}
          <div>
            <div className="text-xs mb-1.5" style={{ color: C.mist }}>Helps with (optional)</div>
            <AreaChips value={form.areas} onChange={(areas) => setForm({ ...form, areas })} />
          </div>
          <input value={form.cue} onChange={(e) => setForm({ ...form, cue: e.target.value })} placeholder="Cue to remember (optional)"
            className="w-full px-4 py-3 rounded-xl text-sm outline-none" style={field} />
          <button onClick={saveClip} disabled={!canSave} className="w-full py-3.5 rounded-xl text-base tracking-[0.15em]"
            style={{ ...H, background: canSave ? C.sea : C.line, color: canSave ? C.deep : C.mist }}>
            ＋ SAVE EXERCISE
          </button>
          {!video && <p className="text-xs" style={{ color: C.mist }}>Without a video this is saved as a link-only move: it shows the reps and opens the post, but can't loop in the app.</p>}
        </section>

        {added.length > 0 && (
          <section className="rounded-2xl p-5" style={panel}>
            <div className="text-[10px] tracking-[0.25em] mb-2" style={{ color: C.mist }}>SAVED FROM THIS POST</div>
            {added.map((c) => (
              <div key={c.id} className="flex items-center justify-between py-1.5 text-sm">
                <span>{c.name} <span style={{ color: C.mist }}>· {c.category}</span></span>
                <span style={{ color: C.sea }}>{c.videoId || c.file ? `${fmtT(c.start)}–${fmtT(c.end)}` : "link"}</span>
              </div>
            ))}
            {video && <p className="text-xs mt-2" style={{ color: C.mist }}>Keep going: mark the next exercise in the same video, or tap Done.</p>}
          </section>
        )}
      </div>
    </div>
  );
}

// =====================================================================
// MOVES TAB
// =====================================================================
export function MovesTab({ state, save, DAYS, onPlay }) {
  const clips = state.clips || [];
  const workouts = state.workouts || [];
  const dayPlan = state.dayPlan || {};
  const [importing, setImporting] = useState(false);
  const [open, setOpen] = useState(null);       // clip id expanded
  const [confirm, setConfirm] = useState(null); // id awaiting a 2nd tap
  const [draft, setDraft] = useState(null);     // workout being built/edited
  const [need, setNeed] = useState([]);         // body areas to focus on while building a workout
  const stateRef = useRef(state);
  stateRef.current = state;

  // New video files from the computer become moves (and sets become workouts).
  useEffect(() => {
    const next = seedSharedMoves(stateRef.current);
    if (next) { stateRef.current = next; save(next); }
  }, []);

  const cats = allCats(clips).filter((c) => clips.some((x) => x.category === c));
  const byId = (id) => clips.find((c) => c.id === id);
  const pool = need.length ? clips.filter((c) => (c.areas || []).some((a) => need.includes(a))) : [];

  const addClip = (clip) => {
    const s = stateRef.current;
    const next = { ...s, clips: [...(s.clips || []), clip] };
    stateRef.current = next;
    save(next);
  };
  const updateClip = (id, patch) => save({ ...state, clips: clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const deleteClip = (clip) => {
    const rest = clips.filter((c) => c.id !== clip.id);
    if (clip.videoId && !rest.some((c) => c.videoId === clip.videoId)) delVideo(clip.videoId).catch(() => {});
    const plan = {};
    Object.keys(dayPlan).forEach((k) => { plan[k] = dayPlan[k].filter((r) => !(r.t === "c" && r.id === clip.id)); });
    save({
      ...state, clips: rest, dayPlan: plan,
      workouts: workouts.map((w) => ({ ...w, items: w.items.filter((id) => id !== clip.id) })),
    });
    setConfirm(null); setOpen(null);
  };

  // ----- rotation days -----
  const planFor = (k) => dayPlan[k] || DAYS[k].exercises.map((e) => ({ t: "b", id: e.id }));
  const setPlan = (k, plan) => save({ ...state, dayPlan: { ...dayPlan, [k]: plan } });
  const resetPlan = (k) => { const p = { ...dayPlan }; delete p[k]; save({ ...state, dayPlan: p }); };
  const move = (arr, i, d) => { const a = [...arr]; const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; };

  // ----- own workouts -----
  const saveDraft = () => {
    if (!draft.name.trim() || !draft.items.length) return;
    const w = { id: draft.id || uid(), name: draft.name.trim(), items: draft.items };
    save({ ...state, workouts: draft.id ? workouts.map((x) => (x.id === w.id ? w : x)) : [...workouts, w] });
    setDraft(null);
  };
  const deleteWorkout = (id) => { save({ ...state, workouts: workouts.filter((w) => w.id !== id) }); setConfirm(null); };
  const workoutItems = (w) => w.items.map(byId).filter(Boolean).map((c) => clipToExercise(c));

  const small = "text-xs px-3 py-2 rounded-lg";

  return (
    <main className="px-4 space-y-4">
      <section className="rounded-2xl p-5" style={panel}>
        <h2 className="text-3xl" style={{ ...H, color: C.sea }}>MOVES</h2>
        <p className="text-sm mt-0.5" style={{ color: C.mist }}>
          Exercises you've collected from trainers and physios. Slice a saved video into moves, then use them in your days or your own workouts.
        </p>
        <button onClick={() => setImporting(true)} className="w-full mt-4 py-3.5 rounded-xl text-lg tracking-[0.15em]" style={{ ...H, background: C.sea, color: C.deep }}>
          ＋ ADD FROM A POST
        </button>
      </section>

      {/* ----- library ----- */}
      {clips.length === 0 && (
        <section className="rounded-2xl p-5 text-sm leading-relaxed" style={{ ...panel, borderStyle: "dashed", color: C.mist }}>
          Nothing here yet. Save or screen-record a post to Photos, tap <span style={{ color: C.foam }}>Add from a post</span>, and mark where each exercise starts and ends.
        </section>
      )}
      {cats.map((cat) => (
        <section key={cat} className="rounded-2xl overflow-hidden" style={panel}>
          <div className="px-5 pt-4 pb-1 text-[10px] tracking-[0.25em]" style={{ color: C.sand }}>{cat.toUpperCase()}</div>
          {clips.filter((c) => c.category === cat).map((c) => (
            <div key={c.id} style={{ borderTop: `1px solid ${C.line}` }}>
              <button className="w-full flex items-center justify-between px-5 py-3 text-left" onClick={() => { setOpen(open === c.id ? null : c.id); setConfirm(null); }}>
                <div>
                  <div className="text-base font-semibold">{c.name}</div>
                  <div className="text-sm" style={{ color: C.sea }}>{c.dose || "—"} <span style={{ color: C.mist }}>· {c.videoId || c.file ? (c.end == null ? "full video" : `video ${fmtT(c.end - c.start)}`) : "link only"}</span></div>
                  {c.areas && c.areas.length > 0 && <div className="text-xs" style={{ color: C.sand }}>{c.areas.join(" · ")}</div>}
                </div>
                <span className="text-xl" style={{ color: C.mist }}>{open === c.id ? "−" : "+"}</span>
              </button>
              {open === c.id && (
                <div className="px-5 pb-4 space-y-2">
                  <div className="flex gap-2 flex-wrap">
                    <button onClick={() => onPlay(c.name, [clipToExercise(c)], 0)} className={small} style={{ background: C.sea, color: C.deep, fontWeight: 600 }}>↻ LOOP IT</button>
                    {c.link && <a href={c.link} target="_blank" rel="noreferrer" className={small} style={{ border: `1px solid ${C.sea}`, color: C.sea, fontWeight: 600 }}>OPEN POST ↗</a>}
                  </div>
                  <input defaultValue={c.name} onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && updateClip(c.id, { name: e.target.value.trim() })}
                    className="w-full px-3 py-2 rounded-lg text-sm outline-none" style={field} />
                  <div className="flex gap-2">
                    <select value={c.category} onChange={(e) => updateClip(c.id, { category: e.target.value })} className="flex-1 px-3 py-2 rounded-lg text-sm outline-none" style={field}>
                      {allCats(clips).map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                    <input defaultValue={c.dose} placeholder="15 reps" onBlur={(e) => e.target.value !== c.dose && updateClip(c.id, { dose: e.target.value.trim() })}
                      className="w-28 px-3 py-2 rounded-lg text-sm outline-none" style={field} />
                  </div>
                  <input defaultValue={c.cue} placeholder="Cue" onBlur={(e) => e.target.value !== c.cue && updateClip(c.id, { cue: e.target.value.trim() })}
                    className="w-full px-3 py-2 rounded-lg text-sm outline-none" style={field} />
                  <div className="text-xs" style={{ color: C.mist }}>Helps with</div>
                  <AreaChips value={c.areas || []} onChange={(areas) => updateClip(c.id, { areas })} />
                  <button onClick={() => (confirm === c.id ? deleteClip(c) : setConfirm(c.id))} className="text-xs" style={{ color: confirm === c.id ? C.alert : C.mist }}>
                    {confirm === c.id ? "Tap again to delete this move" : "Delete move"}
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      ))}

      {/* ----- own workouts ----- */}
      <section className="rounded-2xl p-5" style={panel}>
        <h3 className="text-xl mb-1" style={H}>MY WORKOUTS</h3>
        <p className="text-xs mb-3" style={{ color: C.mist }}>String moves together. Each one loops until you press NEXT.</p>
        {workouts.map((w) => {
          const items = workoutItems(w);
          return (
            <div key={w.id} className="flex items-center justify-between py-2" style={{ borderTop: `1px solid ${C.line}` }}>
              <div className="min-w-0 pr-2">
                <div className="text-sm font-semibold truncate">{w.name}</div>
                <div className="text-xs truncate" style={{ color: C.mist }}>{items.map((x) => x.name).join(" · ") || "empty"}</div>
              </div>
              <div className="flex gap-2 shrink-0">
                <button onClick={() => setDraft({ id: w.id, name: w.name, items: w.items.filter(byId) })} className={small} style={{ border: `1px solid ${C.line}`, color: C.mist }}>Edit</button>
                <button onClick={() => items.length && onPlay(w.name, items, 0)} className={small} style={{ background: items.length ? C.sea : C.line, color: C.deep, fontWeight: 600 }}>▶ START</button>
              </div>
            </div>
          );
        })}
        {!draft && (
          <button onClick={() => setDraft({ id: null, name: "", items: [] })} disabled={!clips.length}
            className="w-full mt-3 py-3 rounded-xl text-sm" style={{ border: `1px solid ${clips.length ? C.sea : C.line}`, color: clips.length ? C.sea : C.mist }}>
            {clips.length ? "＋ New workout" : "Add some moves first"}
          </button>
        )}
        {draft && (
          <div className="mt-3 rounded-xl p-3 space-y-2" style={{ background: C.deep, border: `1px solid ${C.line}` }}>
            <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Workout name (e.g. Morning mobility)"
              className="w-full px-3 py-2.5 rounded-lg text-sm outline-none" style={{ ...field, background: C.panel }} />
            {draft.items.map((id, i) => {
              const c = byId(id);
              return c && (
                <div key={i} className="flex items-center justify-between text-sm py-1">
                  <span>{i + 1}. {c.name} <span style={{ color: C.sea }}>{c.dose}</span></span>
                  <span className="flex gap-1">
                    <button onClick={() => setDraft({ ...draft, items: move(draft.items, i, -1) })} className="w-8 h-8 rounded-lg" style={{ border: `1px solid ${C.line}`, color: C.mist }}>↑</button>
                    <button onClick={() => setDraft({ ...draft, items: move(draft.items, i, 1) })} className="w-8 h-8 rounded-lg" style={{ border: `1px solid ${C.line}`, color: C.mist }}>↓</button>
                    <button onClick={() => setDraft({ ...draft, items: draft.items.filter((_, k) => k !== i) })} className="w-8 h-8 rounded-lg" style={{ border: `1px solid ${C.line}`, color: C.alert }}>✕</button>
                  </span>
                </div>
              );
            })}
            <div className="text-xs pt-1" style={{ color: C.mist }}>What needs attention today?</div>
            <AreaChips value={need} onChange={setNeed} />
            {need.length > 0 && pool.length === 0 && (
              <p className="text-xs" style={{ color: C.sand }}>No moves tagged for that yet. Open a move in the library above and set what it helps with.</p>
            )}
            {pool.map((c) => {
              const inIt = draft.items.includes(c.id);
              return (
                <button key={c.id} onClick={() => !inIt && setDraft({ ...draft, items: [...draft.items, c.id] })}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm text-left"
                  style={{ background: C.panel, border: `1px solid ${inIt ? C.sea : C.line}` }}>
                  <span>
                    {c.name} <span style={{ color: C.sea }}>{c.dose}</span>
                    <span className="block text-xs" style={{ color: C.mist }}>{(c.areas || []).filter((a) => need.includes(a)).join(" · ")}</span>
                  </span>
                  <span className="shrink-0 pl-2" style={{ color: inIt ? C.sea : C.mist }}>{inIt ? "✓ added" : "＋ add"}</span>
                </button>
              );
            })}
            <select value="" onChange={(e) => e.target.value && setDraft({ ...draft, items: [...draft.items, e.target.value] })}
              className="w-full px-3 py-2.5 rounded-lg text-sm outline-none" style={{ ...field, background: C.panel }}>
              <option value="">{need.length ? "＋ Add any other move…" : "＋ Add a move…"}</option>
              {clips.map((c) => <option key={c.id} value={c.id}>{c.category} — {c.name}</option>)}
            </select>
            <div className="flex gap-2 items-center">
              <button onClick={saveDraft} className="flex-1 py-2.5 rounded-lg text-sm font-semibold"
                style={{ background: draft.name.trim() && draft.items.length ? C.sea : C.line, color: C.deep }}>Save workout</button>
              <button onClick={() => { setDraft(null); setConfirm(null); }} className="px-4 py-2.5 rounded-lg text-sm" style={{ border: `1px solid ${C.line}`, color: C.mist }}>Cancel</button>
            </div>
            {draft.id && (
              <button onClick={() => (confirm === draft.id ? (deleteWorkout(draft.id), setDraft(null)) : setConfirm(draft.id))} className="text-xs"
                style={{ color: confirm === draft.id ? C.alert : C.mist }}>
                {confirm === draft.id ? "Tap again to delete this workout" : "Delete workout"}
              </button>
            )}
          </div>
        )}
      </section>

      {/* ----- rotation days ----- */}
      <section className="rounded-2xl p-5" style={panel}>
        <h3 className="text-xl mb-1" style={H}>ROTATION DAYS</h3>
        <p className="text-xs mb-3" style={{ color: C.mist }}>Swap your saved moves into the Power / Torso / Engine days.</p>
        {Object.keys(DAYS).map((k) => {
          const plan = planFor(k);
          return (
            <div key={k} className="py-3" style={{ borderTop: `1px solid ${C.line}` }}>
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold" style={{ background: DAYS[k].color, color: C.deep }}>{k}</span>
                  <span className="text-sm font-semibold">{DAYS[k].name}</span>
                </div>
                {dayPlan[k] && <button onClick={() => resetPlan(k)} className="text-xs" style={{ color: C.mist }}>Reset to original</button>}
              </div>
              {plan.map((r, i) => {
                const ex = r.t === "b" ? DAYS[k].exercises.find((e) => e.id === r.id) : byId(r.id);
                if (!ex) return null;
                return (
                  <div key={i} className="flex items-center justify-between text-sm py-1">
                    <span>{ex.name} <span style={{ color: C.sea }}>{ex.dose}</span>{r.t === "c" && <span style={{ color: C.sand }}> · yours</span>}</span>
                    <span className="flex gap-1">
                      <button onClick={() => setPlan(k, move(plan, i, -1))} className="w-8 h-8 rounded-lg" style={{ border: `1px solid ${C.line}`, color: C.mist }}>↑</button>
                      <button onClick={() => setPlan(k, move(plan, i, 1))} className="w-8 h-8 rounded-lg" style={{ border: `1px solid ${C.line}`, color: C.mist }}>↓</button>
                      <button onClick={() => plan.length > 1 && setPlan(k, plan.filter((_, x) => x !== i))} className="w-8 h-8 rounded-lg" style={{ border: `1px solid ${C.line}`, color: plan.length > 1 ? C.alert : C.line }}>✕</button>
                    </span>
                  </div>
                );
              })}
              {clips.length > 0 && (
                <select value="" onChange={(e) => e.target.value && setPlan(k, [...plan, { t: "c", id: e.target.value }])}
                  className="w-full mt-1 px-3 py-2.5 rounded-lg text-sm outline-none" style={field}>
                  <option value="">＋ Add one of your moves…</option>
                  {clips.map((c) => <option key={c.id} value={c.id}>{c.category} — {c.name}</option>)}
                </select>
              )}
              {workouts.some((w) => w.items.some(byId)) && (
                <select value="" onChange={(e) => {
                  const w = workouts.find((x) => x.id === e.target.value);
                  const ids = w ? w.items.filter(byId) : [];
                  if (ids.length) setPlan(k, ids.map((id) => ({ t: "c", id })));
                }}
                  className="w-full mt-1 px-3 py-2.5 rounded-lg text-sm outline-none" style={field}>
                  <option value="">⇄ Replace this day with one of your workouts…</option>
                  {workouts.filter((w) => w.items.some(byId)).map((w) => <option key={w.id} value={w.id}>{w.name} ({w.items.filter(byId).length} moves)</option>)}
                </select>
              )}
            </div>
          );
        })}
      </section>

      <p className="text-xs px-2 pb-2 leading-relaxed" style={{ color: C.mist }}>
        Videos you pick from Photos are stored on this phone only and are not part of the Export backup (names, reps, cut points and links are). Videos added from your computer are published with the app. They're for your own training — the credit stays with whoever made them.
      </p>

      {importing && <Importer clips={clips} onAdd={addClip} onClose={() => setImporting(false)} />}
    </main>
  );
}
