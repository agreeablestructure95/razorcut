# Razorcut

A free video editor you can talk to. Ask for an edit, by voice or in writing, and it marks the cuts on your timeline in grease pencil. Nothing changes until you accept, and one undo takes the whole plan back.

Your footage never leaves your computer. Decoding, transcription, AI upscaling, frame interpolation and export all run in the browser.

![The editor with a plan marked in red on the timeline and transcript](docs/plan.png)

## Try this

Open the sample footage and ask:

> Tighten the first 15 seconds, remove repeated takes and make three shorts

You'll see the cuts on the timeline and struck through in the transcript, preview the result, then accept it.

## What it does

- **Edits from plain requests.** Silences, filler words, repeated takes, tighter openings, shorts, B-roll from your own files, titles, captions, music, speed, zoom, colour, shape, stabilising, export settings.
- **Edits by deleting words.** Select a sentence in the transcript and cut it; the picture goes with it.
- **A real timeline.** Drag, trim, split, reorder, layer, zoom. Project and files are saved in the browser as you work.
- **Free 4K and 8K.** Real-ESRGAN redraws detail when enlarging, or use a quick standard resize.
- **Free 60 fps and slow motion.** RIFE draws the frames in between.
- **Steadier footage.** It measures how the camera moved and moves the picture the other way.
- **Cleaner sound.** Rumble out, even loudness, music that dips under speech, speed changes that keep the pitch, and a limiter so exports never clip.

## How a request becomes an edit

```
"cut the bit where I apologise"
      │
      ├─ built-in parser ── understands direct requests on the device
      │
      └─ language model ─── gets the transcript and file names, returns steps
                │
          checked against the project: unknown files, impossible
          ranges and cuts of everything are dropped
                │
          timeline operations ── shown as a plan ── accepted ── one undo step
```

Every change, by hand or by the assistant, is an operation in [`src/core/model.ts`](src/core/model.ts) that turns one immutable project into the next. The viewer and the export draw with the same code, so what you see is what you get.

If part of a request isn't understood, it says so instead of skipping it.

## Measured

| | Result |
| --- | --- |
| 500 splits in a row on a 70-minute recording | 95% of frames within 21 ms, longest 34 ms |
| Opening a 70-minute, 240 MB file | 0.3 s |
| Transcribing 76 s of speech | 36 s |
| Export, 10 s at 1080p with captions, music and stabilising | 7 s |
| In-between frames, compared with the true ones | 33.1 dB with AI, 31.2 dB blended, 29.3 dB repeated |

Taken in Chrome on a two-core cloud machine **with no graphics chip**. The picture comparison used one second of the sample footage at 12 fps, so treat it as a check that it works, not a benchmark. AI detail took about 3 s a frame for 320 × 180 footage and about 30 s for 960 × 540 there. A graphics chip should be many times faster, but that hasn't been measured; the export window has a button that times it on yours.

52 automated checks cover the timeline (including 2,000 random edits), speech tools, request parser, model output, stabiliser and sound. Run them with `npm test`.

## Limits

- Best in Chrome or Edge on a computer. Firefox and Safari depend on which video formats they can write.
- AI detail and AI smoothing on long videos take hours without a good graphics chip.
- Whisper often leaves "um" out of a transcript, and a word that isn't there can't be cut by name. The sample's transcript was corrected by hand.
- The assistant works from what's said, not what's shown. It can find scene changes but can't tell what's in a picture.
- It doesn't tell speakers apart, generate footage, or fetch stock clips.
- One person, one computer: there's no shared editing and no render farm.
- The language model runs on a free plan, so long recordings are read in parts and it may ask you to wait.

## Run it

```sh
npm install
npm run dev
```

The language model needs a free [Groq](https://console.groq.com) key in `GROQ_API_KEY`. Without one, direct requests still work. To deploy, import the repository into Vercel and add the same variable there.

## Licence

MIT. Models, fonts and libraries keep their own: see [THIRD_PARTY.md](THIRD_PARTY.md).

Built by [Siddharth T. Selvan](https://agreeablestructure95.github.io/), with Claude as a coding assistant.
