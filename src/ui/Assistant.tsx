import { useEffect, useRef, useState } from "react";
import type { Editor } from "./useEditor";
const IDEAS = [
  "Remove the silences, filler words and repeated takes",
  "Tighten the first 15 seconds",
  "Make 3 shorts",
  "Add captions",
  "Take out the camera shake",
  "Export in 4K at 60 fps with AI detail",
];

export function Assistant({ ed, time }: { ed: Editor; time: number }) {
  const [text, setText] = useState(""),
    [mic, setMic] = useState<"off" | "on" | "reading">("off"),
    [note, setNote] = useState(""),
    end = useRef<(() => void) | null>(null),
    log = useRef<HTMLDivElement>(null),
    thinking = ed.jobs.think;
  useEffect(() => {
    log.current?.scrollTo({ top: 1e9 });
  }, [ed.messages, thinking]);
  const send = (t: string) => {
    setText("");
    void ed.ask(t, time);
  };
  const talk = async () => {
    if (mic === "on") return end.current?.();
    setNote("");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      return setNote("The microphone is blocked. Allow it in the browser's site settings, or type instead.");
    }
    setMic("on");
    try {
      const said = await ed.listenFor(
        stream,
        new Promise<void>((r) => {
          end.current = r;
          setTimeout(r, 25000);
        }).then(() => setMic("reading")),
        (s) => setNote(`Downloading the speech model, ${Math.round(s * 100)}%`),
      );
      setNote("");
      if (said) send(said);
      else setNote("Nothing was heard. Try again, a little closer to the microphone.");
    } catch (e) {
      setNote((e as Error).message);
    }
    setMic("off");
  };
  return (
    <div className="assistant">
      <div className="log" ref={log} aria-live="polite">
        {!ed.messages.length && (
          <div className="ideas">
            <p>Say or type what you want changed. You'll see the plan on the timeline before anything moves.</p>
            {IDEAS.map((i) => (
              <button key={i} onClick={() => send(i)}>
                {i}
              </button>
            ))}
          </div>
        )}
        {ed.messages.map((m, i) => (
          <div key={i} className={`msg ${m.who}`}>
            <p>{m.text}</p>
            {m.proposal && (
              <div className={`plan ${m.state}`}>
                <ul>
                  {m.proposal.list.slice(0, 12).map((l, k) => (
                    <li key={k}>{l}</li>
                  ))}
                  {m.proposal.list.length > 12 && <li>and {m.proposal.list.length - 12} more</li>}
                </ul>
                {m.proposal.notes.length > 0 && <p className="notes">{m.proposal.notes.join(". ")}</p>}
                {m.state === "open" ? (
                  <div className="row">
                    <button className="main" onClick={() => ed.settle(true)}>
                      Accept
                    </button>
                    <button aria-pressed={ed.peek} onClick={() => ed.setPeek(!ed.peek)}>
                      {ed.peek ? "Show marks" : "Preview"}
                    </button>
                    <button onClick={() => ed.settle(false)}>Leave as is</button>
                  </div>
                ) : (
                  <p className="notes">{m.state === "done" ? "Accepted. Undo takes it all back." : "Not used."}</p>
                )}
              </div>
            )}
          </div>
        ))}
        {thinking && <p className="thinking">{thinking.label}…</p>}
      </div>
      {note && (
        <p className="notes" role="status">
          {note}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !thinking) send(text);
        }}
      >
        <textarea
          aria-label="Ask for an edit"
          rows={2}
          placeholder={mic === "on" ? "Listening. Press Stop when you're done." : "Cut the part where I apologise"}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form!.requestSubmit();
            }
          }}
        />
        <div className="row">
          <button
            type="button"
            className={mic === "on" ? "rec" : ""}
            disabled={mic === "reading"}
            onClick={() => void talk()}
          >
            {mic === "on" ? "Stop" : mic === "reading" ? "Reading…" : "Speak"}
          </button>
          <button className="main" disabled={!text.trim() || !!thinking}>
            Ask
          </button>
        </div>
      </form>
      <p className="notes">
        Your footage and voice stay on this computer. For requests that need the language model, your words and the
        transcript go to Groq, which runs it.
      </p>
    </div>
  );
}
