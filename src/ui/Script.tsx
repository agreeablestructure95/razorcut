import { useEffect, useMemo, useRef, useState } from "react";
import { lines, srt } from "../core/speech";
import type { Range } from "../core/model";
import type { Editor } from "./useEditor";
export const LANGUAGES: [string, string][] = [
  ["en", "English"],
  ["hi", "Hindi"],
  ["ta", "Tamil"],
  ["te", "Telugu"],
  ["kn", "Kannada"],
  ["ml", "Malayalam"],
  ["bn", "Bengali"],
  ["mr", "Marathi"],
  ["es", "Spanish"],
  ["fr", "French"],
  ["de", "German"],
  ["pt", "Portuguese"],
  ["it", "Italian"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["zh", "Chinese"],
  ["ar", "Arabic"],
  ["ru", "Russian"],
];

/** The words of the video. Cutting a word here cuts it from the film. */
export function Script({ ed, time, seek }: { ed: Editor; time: number; seek: (t: number) => void }) {
  const { words, proposal, peek } = ed,
    box = useRef<HTMLDivElement>(null),
    [pick, setPick] = useState<[number, number] | null>(null),
    ls = useMemo(() => {
      let i = 0;
      return lines(words).map((l) => {
        const n = l.text.split(" ").length;
        void n;
        const from = i;
        while (i < words.length && words[i].b <= l.b + 1e-6) i++;
        return { ...l, from, to: i };
      });
    }, [words]);
  const now = words.findIndex((w, i) => time >= w.a - 0.02 && time < (words[i + 1]?.a ?? w.b + 0.4)),
    gone = (a: number, b: number) => !peek && !!proposal?.marks.some(([x, y]) => (a + b) / 2 > x && (a + b) / 2 < y);
  useEffect(() => {
    box.current?.querySelector(".now")?.scrollIntoView({ block: "nearest" });
  }, [now]);
  useEffect(() => setPick(null), [words]);
  const read = () => {
    const s = getSelection();
    if (!s || s.isCollapsed || !box.current?.contains(s.anchorNode)) return setPick(null);
    const at = (n: Node | null) =>
        Number((n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>("[data-w]")?.dataset.w ?? NaN),
      a = at(s.anchorNode),
      b = at(s.focusNode);
    if (Number.isNaN(a) || Number.isNaN(b)) return;
    setPick([Math.min(a, b), Math.max(a, b)]);
  };
  const range = (): Range => {
    const [a, b] = pick!;
    return [
      a ? Math.max(words[a - 1].b, words[a].a - 0.08) : words[a].a,
      words[b + 1] ? Math.min(words[b + 1].a, words[b].b + 0.12) : words[b].b,
    ];
  };
  const silent = [...new Set(ed.seq.clips.map((c) => c.asset))].filter(
      (id) => ed.assets[id]?.kind === "video" && !ed.assets[id].words,
    ),
    busy = Object.keys(ed.jobs).some((k) => k.startsWith("listen"));
  const save = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([srt(words)], { type: "text/plain" }));
    a.download = "captions.srt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="script">
      {(silent.length > 0 || busy) && (
        <div className="need">
          <p>
            With a transcript you can edit by deleting words, add captions, and ask for changes to what's said. It's
            made on this computer.
          </p>
          <div className="row">
            <select aria-label="Language spoken" value={ed.language} onChange={(e) => ed.setLanguage(e.target.value)}>
              {LANGUAGES.map(([k, n]) => (
                <option key={k} value={k}>
                  {n}
                </option>
              ))}
            </select>
            <button className="main" disabled={busy} onClick={() => silent.forEach((id) => void ed.listen(id))}>
              {busy ? "Transcribing" : "Transcribe"}
            </button>
          </div>
        </div>
      )}
      <div className="words" ref={box} onPointerUp={() => setTimeout(read)} onKeyUp={read}>
        {ls.map((l) => (
          <p key={l.i} className={gone(l.a, l.b) ? "gone" : ""}>
            <button className="when" onClick={() => seek(l.a)} aria-label={`Go to ${l.a.toFixed(0)} seconds`}>
              {Math.floor(l.a / 60)}:{String(Math.floor(l.a % 60)).padStart(2, "0")}
            </button>
            <span>
              {words.slice(l.from, l.to).map((w, k) => {
                const i = l.from + k;
                return (
                  <span
                    key={i}
                    data-w={i}
                    className={`${i === now ? "now" : ""} ${gone(w.a, w.b) ? "gone" : ""} ${pick && i >= pick[0] && i <= pick[1] ? "pick" : ""}`}
                    onClick={() => getSelection()?.isCollapsed && seek(w.a + 0.01)}
                  >
                    {w.text}{" "}
                  </span>
                );
              })}
            </span>
          </p>
        ))}
        {!words.length && !silent.length && <p className="none">No speech was found in this video.</p>}
      </div>
      {pick ? (
        <div className="foot">
          <button
            className="main"
            onClick={() =>
              ed.act(
                { op: "cut", ranges: [range()] },
                `Cut "${words
                  .slice(pick[0], Math.min(pick[1] + 1, pick[0] + 5))
                  .map((w) => w.text)
                  .join(" ")}${pick[1] - pick[0] > 4 ? "…" : ""}"`,
              )
            }
          >
            Cut these words
          </button>
          <button onClick={() => ed.act({ op: "keep", ranges: [range()] })}>Keep only these</button>
          <button
            onClick={() =>
              ed.act({
                op: "short",
                name: words
                  .slice(pick[0], pick[0] + 5)
                  .map((w) => w.text)
                  .join(" "),
                ranges: [range()],
              })
            }
          >
            Make a short
          </button>
        </div>
      ) : (
        words.length > 0 && (
          <div className="foot">
            <span>Select words to cut them.</span>
            <button onClick={save}>Save captions file</button>
          </div>
        )
      )}
    </div>
  );
}
