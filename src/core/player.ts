/** Plays a sequence. Sound keeps time; the picture shows the latest frame it can and skips the rest. */
import { at, duration, heard, type Asset, type Seq, type Word } from "./model";
import { Reel, type Frame } from "./media";
import { draw, size } from "./picture";
import { place } from "./sound";

export class Player {
  t = 0;
  playing = false;
  private seq!: Seq;
  private assets: Record<string, Asset> = {};
  private words: Word[] = [];
  private reels = new Map<string, Reel>();
  private audio?: AudioContext;
  private bus?: GainNode;
  private zero = 0;
  private run = 0;
  private busy = false;
  private again = false;
  constructor(
    private canvas: HTMLCanvasElement,
    private onTime: (t: number, playing: boolean) => void,
    private preview = 720,
  ) {}
  set(seq: Seq, assets: Record<string, Asset>) {
    const same = this.seq === seq;
    this.seq = seq;
    this.assets = assets;
    this.words = heard(seq, assets);
    const [w, h] = size(seq.aspect, this.preview);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (!same && this.playing) this.pause();
    this.t = Math.min(this.t, Math.max(0, duration(seq) - 0.01));
    void this.paint();
  }
  private reel(key: string, asset: string) {
    let r = this.reels.get(key);
    if (!r) this.reels.set(key, (r = new Reel(asset, this.preview)));
    return r;
  }
  async paint() {
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.again = false;
        const s = this.seq,
          t = this.t,
          p = at(s, t),
          top = new Map<string, Frame | null>();
        const [main] = await Promise.all([
          p ? this.reel(p.clip.asset, p.clip.asset).at(p.source) : null,
          ...s.overs
            .filter((o) => o.asset && t >= o.start && t < o.start + o.dur)
            .map(async (o) => {
              top.set(o.id, await this.reel(o.id, o.asset!).at(o.in + t - o.start));
            }),
        ]);
        if (s === this.seq)
          draw(
            this.canvas.getContext("2d")!,
            this.canvas.width,
            this.canvas.height,
            s,
            this.assets,
            t,
            main,
            top,
            this.words,
          );
      } while (this.again && !this.playing);
    } finally {
      this.busy = false;
    }
  }
  async seek(t: number) {
    const was = this.playing;
    if (was) this.pause();
    this.t = Math.max(0, Math.min(t, Math.max(0, duration(this.seq) - 0.01)));
    this.onTime(this.t, false);
    await this.paint();
    if (was) await this.play();
  }
  async play() {
    const end = duration(this.seq);
    if (this.playing || end <= 0) return;
    if (this.t >= end - 0.05) this.t = 0;
    const ctx = (this.audio ??= new AudioContext());
    await ctx.resume();
    this.bus = ctx.createGain();
    this.bus.connect(ctx.destination);
    this.playing = true;
    const run = ++this.run;
    this.zero = ctx.currentTime + 0.12 - this.t;
    void (async () => {
      const from = this.t;
      for await (const until of place(ctx, this.bus!, this.seq, this.assets, this.words, from, end, this.zero)) {
        while (run === this.run && until - (ctx.currentTime - this.zero) > 5)
          await new Promise((r) => setTimeout(r, 200));
        if (run !== this.run) return;
      }
    })();
    const tick = () => {
      if (run !== this.run) return;
      this.t = Math.max(this.t, ctx.currentTime - this.zero);
      if (this.t >= end) {
        this.t = end - 0.01;
        this.pause();
        return;
      }
      this.onTime(this.t, true);
      void this.paint();
      requestAnimationFrame(tick);
    };
    tick();
  }
  pause() {
    this.run++;
    this.playing = false;
    const b = this.bus;
    if (b) {
      b.gain.value = 0;
      setTimeout(() => b.disconnect(), 50);
    }
    this.onTime(this.t, false);
    void this.paint();
  }
  forget() {
    for (const r of this.reels.values()) void r.close();
    this.reels.clear();
  }
}
