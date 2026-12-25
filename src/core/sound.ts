/** Places every piece of sound on a clock: the live one for playback, an offline one for export. */
import { AudioBufferSink } from "mediabunny";
import { duration, length, type Asset, type Range, type Seq, type Word } from "./model";
import { sources } from "./media";

/** Clearer speech: rumble out, a little presence, even loudness. */
export function voice(ctx: BaseAudioContext, dest: AudioNode, s: Seq, assets: Record<string, Asset>): AudioNode {
  if (!s.clean) return dest;
  const cut = ctx.createBiquadFilter(),
    air = ctx.createBiquadFilter(),
    even = ctx.createDynamicsCompressor(),
    up = ctx.createGain(),
    out = ctx.createGain(),
    p = s.clips
      .flatMap((c) => assets[c.asset]?.peaks ?? [])
      .filter((x) => x > 0.02)
      .sort((a, b) => a - b),
    loud = p[Math.floor(p.length * 0.9)] ?? 0.5;
  cut.type = "highpass";
  cut.frequency.value = 85;
  air.type = "peaking";
  air.frequency.value = 3200;
  air.Q.value = 0.8;
  air.gain.value = 3;
  even.threshold.value = -24;
  even.ratio.value = 3;
  even.attack.value = 0.005;
  even.release.value = 0.15;
  up.gain.value = Math.min(4, Math.max(0.5, 0.55 / loud));
  out.gain.value = 1.5;
  cut.connect(air).connect(up).connect(even).connect(out).connect(dest);
  return cut;
}
/** Changes speed without changing pitch, by overlapping short pieces where the waves line up (WSOLA). */
export function stretch(input: Float32Array[], rate: number, speed: number, want: number): Float32Array[] {
  const n = Math.round(rate * 0.04) & ~1,
    hop = n / 2,
    seek = Math.round(rate * 0.01),
    win = Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)),
    size = input[0].length,
    out = input.map(() => new Float32Array(want + n)),
    m = input[0];
  let prev = -1;
  for (let k = 0; k * hop < want; k++) {
    let p = Math.round((k * hop - hop) * speed) + 0;
    if (k > 0 && prev >= 0) {
      const goal = prev + hop;
      let best = -Infinity,
        at = p;
      for (let d = -seek; d <= seek; d += 2) {
        let c = 0,
          e = 1e-6;
        for (let i = 0; i < hop; i += 6) {
          const a = m[goal + i] ?? 0,
            b = m[p + d + i] ?? 0;
          c += a * b;
          e += b * b;
        }
        c /= Math.sqrt(e);
        if (c > best) {
          best = c;
          at = p + d;
        }
      }
      p = at;
    }
    for (let ch = 0; ch < input.length; ch++)
      for (let i = 0; i < n; i++) {
        const o = k * hop - hop + i,
          x = p + i;
        if (o >= 0 && x >= 0 && x < size) out[ch][o] += input[ch][x] * win[i];
      }
    prev = p;
  }
  return out.map((o) => o.subarray(0, want));
}
/** Turns down just before a peak that would clip, and back up after. A browser's own compressor also adds gain, so it can't do this. */
export function limit(ch: Float32Array[], rate: number, top = 0.97) {
  const n = ch[0].length,
    ahead = Math.round(rate * 0.004),
    back = 1 - Math.exp(-1 / (rate * 0.08)),
    need = new Float32Array(n + 1);
  let any = false;
  for (let i = 0; i < n; i++) {
    let p = 0;
    for (const c of ch) p = Math.max(p, Math.abs(c[i]));
    need[i] = p > top ? top / p : 1;
    any ||= p > top;
  }
  if (!any) return;
  need[n] = 1;
  for (let i = n - 1; i >= 0; i--) need[i] = Math.min(need[i], need[i + 1] + 1 / ahead); // slope down to each peak in time
  let g = 1;
  for (let i = 0; i < n; i++) {
    g = Math.min(need[i], g + (1 - g) * back);
    for (const c of ch) c[i] *= g;
  }
}
/** Stretches with speech, joined across short gaps, so music dips once and not on every word. */
export function talking(words: Word[]): Range[] {
  const out: Range[] = [];
  for (const w of words) {
    const l = out.at(-1);
    if (l && w.a - l[1] < 0.8) l[1] = w.b;
    else out.push([w.a - 0.25, w.b]);
  }
  return out;
}
export function dip(t: number, talk: Range[]) {
  let g = 1;
  for (const [a, b] of talk) {
    if (t < a - 0.3) break;
    const k = t < a ? (a - t) / 0.3 : t <= b ? 0 : Math.min(1, (t - b) / 0.6);
    g = Math.min(g, 0.25 + 0.75 * k);
  }
  return g;
}

export async function* place(
  ctx: BaseAudioContext,
  dest: AudioNode,
  s: Seq,
  assets: Record<string, Asset>,
  words: Word[],
  from: number,
  to: number,
  zero: number,
): AsyncGenerator<number> {
  type Part = { asset: string; start: number; end: number; in: number; speed: number; gain: number; duck: boolean };
  const parts: Part[] = [];
  let t = 0;
  for (const c of s.clips) {
    const l = length(c);
    parts.push({ asset: c.asset, start: t, end: t + l, in: c.in, speed: c.speed, gain: c.gain, duck: false });
    t += l;
  }
  for (const m of s.music)
    parts.push({
      asset: m.asset,
      start: m.start,
      end: m.start + m.dur,
      in: m.in,
      speed: 1,
      gain: m.gain,
      duck: m.duck,
    });
  const talk = talking(words),
    step = 4,
    speech = voice(ctx, dest, s, assets);
  // in slices of a few seconds, so nothing waits for a whole film
  for (let a = from; a < to; a += step) {
    const b = Math.min(to, a + step);
    await Promise.all(
      parts
        .filter((p) => p.end > a && p.start < b && p.gain > 0 && sources.get(p.asset)?.audio)
        .map(async (p) => {
          const g = ctx.createGain(),
            x = Math.max(a, p.start),
            y = Math.min(b, p.end),
            live = (v: number) => Math.max(ctx.currentTime, zero + v),
            edge = 0.006;
          g.connect(p.duck || !s.clips.some((c) => c.asset === p.asset) ? dest : speech);
          if (p.duck) {
            const n = Math.max(2, Math.ceil((y - x) * 20)),
              curve = Float32Array.from({ length: n }, (_, i) => p.gain * dip(x + ((y - x) * i) / (n - 1), talk));
            if (zero + x >= ctx.currentTime && y - x > 0.05) g.gain.setValueCurveAtTime(curve, zero + x, y - x - 0.001);
            else g.gain.value = curve[0];
          } else {
            g.gain.value = p.gain;
            if (x === p.start && zero + x >= ctx.currentTime) {
              g.gain.setValueAtTime(0, zero + x);
              g.gain.linearRampToValueAtTime(p.gain, zero + x + edge);
            }
            if (y === p.end && y - x > 0.03) {
              g.gain.setValueAtTime(p.gain, live(y - edge));
              g.gain.linearRampToValueAtTime(0, live(y));
            }
          }
          const sa = p.in + (x - p.start) * p.speed,
            sb = p.in + (y - p.start) * p.speed;
          if (p.speed !== 1) {
            const tail = 0.01 * p.speed,
              bufs: { buffer: AudioBuffer; timestamp: number }[] = [];
            for await (const b of new AudioBufferSink(sources.get(p.asset)!.audio!).buffers(sa, sb + tail))
              bufs.push(b);
            if (!bufs.length) return;
            const r = bufs[0].buffer.sampleRate,
              chs = bufs[0].buffer.numberOfChannels,
              flat = Array.from({ length: chs }, () => new Float32Array(Math.ceil((sb + tail - sa) * r)));
            for (const { buffer, timestamp } of bufs)
              for (let c = 0; c < chs; c++) {
                const d = buffer.getChannelData(c),
                  o = Math.round((timestamp - sa) * r);
                for (let i = Math.max(0, -o); i < d.length && o + i < flat[c].length; i++) flat[c][o + i] = d[i];
              }
            const want = Math.ceil((y - x) * r),
              done = stretch(flat, r, p.speed, want),
              b = ctx.createBuffer(chs, want, r);
            done.forEach((d, c) => b.copyToChannel(d as Float32Array<ArrayBuffer>, c));
            const n = ctx.createBufferSource();
            n.buffer = b;
            n.connect(g);
            const late = Math.max(0, ctx.currentTime - (zero + x));
            if (late < y - x) n.start(zero + x + late, late);
            return;
          }
          for await (const { buffer, timestamp, duration: d } of new AudioBufferSink(
            sources.get(p.asset)!.audio!,
          ).buffers(sa, sb)) {
            const lo = Math.max(sa, timestamp),
              hi = Math.min(sb, timestamp + d);
            if (hi <= lo) continue;
            const n = ctx.createBufferSource();
            n.buffer = buffer;
            n.connect(g);
            let when = zero + p.start + (lo - p.in) / p.speed,
              skip = lo - timestamp;
            const late = ctx.currentTime - when;
            if (late > 0) {
              when = ctx.currentTime;
              skip += late * p.speed;
            }
            if (skip < d && hi - timestamp > skip) n.start(when, skip, hi - timestamp - skip);
          }
        }),
    );
    yield b;
  }
}
/** The finished mix, a window at a time, so an hour doesn't have to fit in memory. */
export async function* mix(
  s: Seq,
  assets: Record<string, Asset>,
  words: Word[],
  rate = 48000,
  window = 20,
): AsyncGenerator<AudioBuffer> {
  const end = duration(s);
  for (let a = 0; a < end - 1e-3; a += window) {
    const n = Math.min(window, end - a),
      lead = Math.min(1, a),
      ctx = new OfflineAudioContext(2, Math.max(1, Math.round((n + lead) * rate)), rate);
    for await (const _ of place(ctx, ctx.destination, s, assets, words, a - lead, a + n, lead - a)) void _;
    const whole = await ctx.startRendering();
    limit([whole.getChannelData(0), whole.getChannelData(1)], rate);
    const skip = Math.round(lead * rate);
    if (!skip) {
      yield whole;
      continue;
    } // the lead-in settles the limiter
    const part = new AudioBuffer({ numberOfChannels: 2, length: whole.length - skip, sampleRate: rate });
    for (let c = 0; c < 2; c++) part.copyToChannel(whole.getChannelData(c).subarray(skip), c);
    yield part;
  }
}
