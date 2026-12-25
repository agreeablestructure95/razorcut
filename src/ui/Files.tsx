import type { Editor } from "./useEditor";
import { sources } from "../core/media";
export function Files({ ed, time, pick }: { ed: Editor; time: number; pick: () => void }) {
  return (
    <div className="files">
      <div className="row">
        <button className="main" onClick={pick}>
          Add files
        </button>
        <span>Video, sound or pictures</span>
      </div>
      <ul>
        {Object.values(ed.assets).map((a) => {
          const t = sources.get(a.id)?.thumbs?.[1];
          return (
            <li key={a.id}>
              {t ? (
                <canvas
                  width={96}
                  height={54}
                  ref={(c) => {
                    const x = c?.getContext("2d");
                    if (x) {
                      const k = Math.max(96 / t.width, 54 / t.height);
                      x.drawImage(t, (96 - t.width * k) / 2, (54 - t.height * k) / 2, t.width * k, t.height * k);
                    }
                  }}
                />
              ) : (
                <span className="blank" />
              )}
              <div>
                <strong>{a.name}</strong>
                <span>
                  {a.kind === "image"
                    ? `${a.w} × ${a.h}`
                    : `${Math.floor(a.dur / 60)}:${String(Math.floor(a.dur % 60)).padStart(2, "0")}${a.h ? `, ${a.w} × ${a.h}, ${Math.round(a.fps)} fps` : ""}`}
                </span>
                <div className="row">
                  {a.kind !== "audio" && (
                    <>
                      <button onClick={() => ed.act({ op: "append", asset: a.id })}>Add to end</button>
                      <button
                        onClick={() =>
                          ed.act({
                            op: "overlay",
                            asset: a.id,
                            from: time,
                            to: time + (a.kind === "image" ? 4 : a.dur),
                            place: "full",
                          })
                        }
                      >
                        Lay over here
                      </button>
                    </>
                  )}
                  {a.kind === "audio" && (
                    <button onClick={() => ed.act({ op: "music", asset: a.id, gain: 0.35, duck: true })}>
                      Use as music
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
