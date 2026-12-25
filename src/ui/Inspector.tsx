import type { Editor } from "./useEditor";
import type { Aspect } from "../core/model";
/** A slider that writes to history once, when it's let go. */
function Slide({
  label,
  value,
  min,
  max,
  step,
  show,
  on,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  show: (v: number) => string;
  on: (v: number) => void;
}) {
  return (
    <label className="slide">
      <span>{label}</span>
      <input
        key={value}
        type="range"
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        onInput={(e) => {
          (e.currentTarget.nextElementSibling as HTMLElement).textContent = show(Number(e.currentTarget.value));
        }}
        onPointerUp={(e) => Number(e.currentTarget.value) !== value && on(Number(e.currentTarget.value))}
        onKeyUp={(e) => Number(e.currentTarget.value) !== value && on(Number(e.currentTarget.value))}
      />
      <output>{show(value)}</output>
    </label>
  );
}
const pc = (v: number) => `${Math.round(v * 100)}%`;
export function Inspector({ ed, time }: { ed: Editor; time: number }) {
  const s = ed.seq,
    c = s.clips.find((c) => c.id === ed.selected),
    o = s.overs.find((o) => o.id === ed.selected),
    m = s.music.find((m) => m.id === ed.selected),
    l = s.look,
    del = (
      <button
        onClick={() => {
          ed.act({ op: "drop", id: ed.selected! }, "Delete");
          ed.select(null);
        }}
      >
        Delete
      </button>
    );
  if (c)
    return (
      <div className="inspect">
        <h2>{ed.assets[c.asset]?.name}</h2>
        <Slide
          label="Speed"
          value={c.speed}
          min={0.25}
          max={4}
          step={0.05}
          show={(v) => `${+v.toFixed(2)}×`}
          on={(speed) => ed.act({ op: "clip", id: c.id, patch: { speed } })}
        />
        <Slide
          label="Volume"
          value={c.gain}
          min={0}
          max={2}
          step={0.05}
          show={pc}
          on={(gain) => ed.act({ op: "clip", id: c.id, patch: { gain } })}
        />
        <Slide
          label="Zoom"
          value={c.zoom}
          min={1}
          max={3}
          step={0.05}
          show={(v) => `${+v.toFixed(2)}×`}
          on={(zoom) => ed.act({ op: "clip", id: c.id, patch: { zoom } })}
        />
        <Slide
          label="Left or right"
          value={c.pan}
          min={-1}
          max={1}
          step={0.05}
          show={(v) => (v === 0 ? "Centre" : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? "left" : "right"}`)}
          on={(pan) => ed.act({ op: "clip", id: c.id, patch: { pan } })}
        />
        <label className="tick">
          <input
            type="checkbox"
            checked={c.steady}
            onChange={(e) => ed.act({ op: "clip", id: c.id, patch: { steady: e.target.checked } })}
          />
          Take out camera shake
        </label>
        {del}
      </div>
    );
  if (o)
    return (
      <div className="inspect">
        <h2>{o.kind === "text" ? "Text" : ed.assets[o.asset!]?.name}</h2>
        {o.kind === "text" && (
          <textarea
            aria-label="Text on screen"
            key={o.id}
            rows={2}
            defaultValue={o.text}
            onBlur={(e) =>
              e.target.value !== o.text &&
              ed.act({ op: "over", id: o.id, patch: { text: e.target.value } }, "Edit text")
            }
          />
        )}
        <label className="pick">
          Place
          <select
            value={o.place}
            onChange={(e) => ed.act({ op: "over", id: o.id, patch: { place: e.target.value as typeof o.place } })}
          >
            {(o.kind === "text" ? ["top", "middle", "bottom"] : ["full", "corner"]).map((p) => (
              <option key={p} value={p}>
                {{ top: "Top", middle: "Middle", bottom: "Bottom", full: "Whole picture", corner: "Corner" }[p]}
              </option>
            ))}
          </select>
        </label>
        {del}
      </div>
    );
  if (m)
    return (
      <div className="inspect">
        <h2>{ed.assets[m.asset]?.name}</h2>
        <Slide
          label="Volume"
          value={m.gain}
          min={0}
          max={1.5}
          step={0.05}
          show={pc}
          on={(gain) => ed.act({ op: "track", id: m.id, patch: { gain } })}
        />
        <label className="tick">
          <input
            type="checkbox"
            checked={m.duck}
            onChange={(e) => ed.act({ op: "track", id: m.id, patch: { duck: e.target.checked } })}
          />
          Lower it while someone talks
        </label>
        {del}
      </div>
    );
  const end = s.clips.reduce((t, c) => t + (c.out - c.in) / c.speed, 0);
  return (
    <div className="inspect">
      <h2>Whole video</h2>
      <label className="pick">
        Shape
        <select value={s.aspect} onChange={(e) => ed.act({ op: "aspect", aspect: e.target.value as Aspect })}>
          {["16:9", "9:16", "1:1", "4:5"].map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </label>
      <label className="pick">
        Captions
        <select value={s.captions} onChange={(e) => ed.act({ op: "captions", style: e.target.value as "off" })}>
          <option value="off">Off</option>
          <option value="clean">Clean</option>
          <option value="bold">Bold, word by word</option>
        </select>
      </label>
      <Slide
        label="Brightness"
        value={l.light}
        min={0.5}
        max={1.5}
        step={0.02}
        show={pc}
        on={(light) => ed.act({ op: "look", patch: { light } })}
      />
      <Slide
        label="Contrast"
        value={l.contrast}
        min={0.5}
        max={1.5}
        step={0.02}
        show={pc}
        on={(contrast) => ed.act({ op: "look", patch: { contrast } })}
      />
      <Slide
        label="Colour"
        value={l.colour}
        min={0}
        max={2}
        step={0.02}
        show={pc}
        on={(colour) => ed.act({ op: "look", patch: { colour } })}
      />
      <Slide
        label="Warmth"
        value={l.warmth}
        min={-1}
        max={1}
        step={0.05}
        show={(v) => (v === 0 ? "None" : `${v > 0 ? "+" : ""}${Math.round(v * 100)}`)}
        on={(warmth) => ed.act({ op: "look", patch: { warmth } })}
      />
      <label className="tick">
        <input type="checkbox" checked={s.clean} onChange={(e) => ed.act({ op: "clean", on: e.target.checked })} />
        Clean up the voice
      </label>
      <label className="tick">
        <input
          type="checkbox"
          checked={s.clips.length > 0 && s.clips.every((c) => c.steady)}
          onChange={(e) => ed.act({ op: "steady", on: e.target.checked })}
        />
        Take out camera shake
      </label>
      <button
        onClick={() =>
          ed.act({
            op: "text",
            text: "Your text",
            from: Math.min(time, end - 0.5),
            to: Math.min(time, end - 0.5) + 3,
            place: "bottom",
          })
        }
      >
        Add text here
      </button>
    </div>
  );
}
