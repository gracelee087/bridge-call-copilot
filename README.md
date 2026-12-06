# Bridge — a call copilot for when words get stuck

You talk in your own voice. When a word gets stuck, Bridge holds the line ("One moment, please") and then says the line for you, using only facts from the prep card you filled in before the call.

> **Simulation only.** Bridge does not place real phone calls. The other side is a simulated receptionist. Bridge stores no audio.

## Try it

| Way | What you see | What you need |
|---|---|---|
| **[Demo video](https://youtu.be/5xUrvTInauY)** | Problem, idea, how to use it, a practice call, the tech | nothing |
| **[Hosted demo](https://bridge-call-copilot.vercel.app)** | The app replays calls that were recorded from the real app (3 scenarios, all with recorded voices) | a browser |
| **▶ Watch a demo call** (run locally) | A live call: a simulated caller speaks, gets stuck on every second turn, and Bridge steps in | Node + your own model access, no microphone |
| **📞 Start call** (run locally) | You speak; Bridge helps when you get stuck | the above + Chrome or Edge + a microphone |

**The hosted demo has no API key on the server,** so it cannot make live model calls and replays recorded ones instead. To make live calls, run Bridge on your own computer with **your own Anthropic API key**: see [Run it locally](#run-it-locally).

## The problem

- **People who stammer:** 98% find it hard to phone businesses. On their last business call, 14% were hung up on, and only 36% of call-centre staff knew that a silence can be a stammer block. Source: [STAMMA, 2025](https://www.mynewsdesk.com/uk/stamma/pressreleases/uk-businesses-failing-in-their-duty-to-people-who-stammer-3410860).
- **Anxious or second-language callers:** in Germany, 36% of people (44% of 16–29 year-olds) have put off a necessary call because of anxiety. Source: [Bitkom, 2025](https://www.bitkom.org/Presse/Presseinformation/Angst-telefonieren-Anrufe-aufschieben).

The difficulty is not the whole call. It is a few seconds of silence on the key facts: a name, a date of birth, a number. In those seconds the other side gets impatient, guesses, or hangs up.

## How it works

1. **Prep card.** Before the call, write down what it will need, such as your name, date of birth, insurance and the reason for the call.
2. **You speak.** The browser transcribes you live (Web Speech API). Your words appear in the transcript as you say them.
3. **Stuck detection.** A sentence that looks finished is sent after 1.2 s of quiet. Half a sentence ("my date of birth is") is held back. If you are silent for longer than a threshold (2.5 s by default) during your turn, or for 1.2 s right after the optional stutter detector heard a block (see below), Bridge:
   - says a hold-on line, which resets the other side's patience;
   - then speaks the line it has already prepared. That line answers the latest question and, if you had started a sentence, completes it.
4. **Grounded only.** Bridge answers only from your prep card. If the fact is not on the card, it asks to come back to it instead of guessing.
5. **Manual controls.** "⏸ One moment", "▶ Say it for me", or type a line for Bridge to say.

The other side's replies stream into the transcript word by word, and each sentence is spoken as soon as it is complete.

## Evaluation

Both evals use our own test cases and simulated calls. They show that the system behaves as designed. **They are not a study with people who stammer.**

**1. Copilot accuracy** (`node eval/run_assist.mjs`, 41 hand-written cases over the 3 scenarios)

| Metric | Result |
|---|---|
| Answerable questions: correct fact (includes 4 cases where the other side offers an option that fits the card) | 28/28 |
| Starts of sentences (e.g. "It's the th- th-") completed as a whole sentence | 5/5 |
| Fact not on the card: no made-up answer | 13/13 |
| Replies containing a number that is neither on the card nor in the question | 0 |
| Time for one Bridge line (median / p90) | ~0.8 s / ~1.1 s |

**2. End-to-end simulated calls** (`node eval/run_calls.mjs`): 3 scenarios × impatience 2–3 × the caller stuck on 50% or 100% of turns, 12 calls.

| Metric | Result |
|---|---|
| Calls that reached their goal (booking made, card blocked, repair arranged) | 12/12 |
| Lines Bridge spoke | 42 |
| Bridge lines with a number found neither on the card nor in what the other side said | 0 |
| Median turns by the other side | 7 |

Results are saved to `eval/results_assist.json` and `eval/results_calls.json`. All numbers above are from runs on 2026-12-05.

**3. Every button, in a real browser** (`node scripts/ui_test.mjs`, headless Chrome)

16 tests drive the running app the way a user would:
- **Buttons and settings (11):** scenario switch, a call with typed answers, "One moment", "Say it for me", a typed line for Bridge, End call, an edited prep card, auto-help after silence, the other side hanging up when auto-help is off, the detector switch, a whole live demo call.
- **Speech path (4):** a scripted recogniser stands in for the browser's own and sends the same events. Words appear while you speak; a finished sentence is sent; half a sentence followed by silence is *not* sent and Bridge completes it; a blocked microphone shows a message and typing still works.
- **Hosted mode (1):** the recorded demo replays all 3 scenarios and makes zero model calls.

Two real bugs were found this way and fixed. "Say it for me" was ignored while Bridge was still saying the hold-on line. And half a sentence ("my full name is") was sent as a finished turn, because speech recognition marks words as final at every pause; `public/unfinished.js` now holds such turns back.

What these tests do **not** cover: how well the browser's real speech recognition hears you. Chrome's recogniser returned no transcript for a synthetic voice fed in as a fake microphone, so that part has to be checked by a person with a real microphone.

**4. Stutter detector (fine-tuned model)** (`ml/train_block_detector.py`, run on a Colab T4)

A silence timer cannot tell a stammer block from thinking time. So we fine-tuned `facebook/wav2vec2-base` to classify a 3-second clip as *disfluent* (block, prolongation, sound or word repetition) or *fluent*.
- **Data:** SEP-28k + FluencyBank (Apple; annotations CC BY-NC 4.0, audio copyright with the podcast owners). A label counts if at least 2 of 3 annotators chose it. Clips with poor audio, music or no speech are dropped. Used only for training and evaluation; not redistributed.
- **Split by podcast show**, so the test speakers were never seen in training: train 18,763 clips (4 shows), validation 2,810 (2 shows), test 5,929 (3 shows).
- 3 epochs, frozen CNN feature encoder; the epoch with the best validation F1 (epoch 2) is kept. The decision threshold (0.45) is tuned on validation.

| Test set (unseen shows) | Precision | Recall | F1 | AUROC |
|---|---|---|---|---|
| Always say "disfluent" | 0.327 | 1.000 | 0.493 | 0.500 |
| Longest pause in the clip (what a silence timer sees) | 0.340 | 0.882 | 0.491 | 0.525 |
| Logistic regression on energy / pause features | 0.344 | 0.872 | 0.493 | 0.561 |
| Fine-tuned wav2vec2-base (95M params; **used in the app**) | 0.689 | 0.629 | 0.658 | 0.831 |
| **Fine-tuned WavLM Large** (316M params) | **0.766** | **0.695** | **0.729** | **0.884** |

| wav2vec2-base, threshold 0.5 | Precision | Recall | F1 |
|---|---|---|---|
| Train | 0.901 | 0.783 | 0.838 |
| Validation | 0.783 | 0.705 | 0.742 |
| Test | 0.709 | 0.603 | 0.652 |

WavLM Large over-fits less: its train / validation / test F1 is 0.848 / 0.809 / 0.729, against 0.838 / 0.742 / 0.652 for wav2vec2-base.

The pause-based baseline is barely better than chance (AUROC 0.525): pauses alone do not separate stammered from fluent speech. The fine-tuned models are clearly better but still miss about a third of disfluent clips. These are podcast recordings; we have not measured them on phone-quality audio or with Bridge users.

**Why the app uses the smaller model.** On a laptop CPU, one 3-second clip takes ~0.3 s with wav2vec2-base but ~2.2 s with WavLM Large, too slow to refresh twice a second during a call. On a T4 GPU they take ~5 ms and ~13 ms.

**Two things we tried that did not help** (`ml/operating_point.py`, `--strict`):
- *A high-precision threshold.* The lowest threshold with precision ≥ 0.9 on the validation shows is 0.84. On the test shows it gives precision 0.840 but recall only 0.371, so most blocks would be missed.
- *Training only on clear-cut clips* (all 3 annotators agree). Test F1 on clear-cut clips was 0.727, but the normal wav2vec2-base model already scores 0.733 on the same clips. The higher number came from an easier test, not a better model, and train F1 of 0.947 showed strong over-fitting.

## Run it locally

Requirements: Node 22+, Chrome or Edge (for speech recognition), and your own model access: an Anthropic API key, or a Claude Code login.

```bash
npm install
cp .env.example .env     # then put your own key in .env (the file is git-ignored)
npm run dev              # http://localhost:3000
```

`.env` for the **Anthropic API backend** (get a key at [console.anthropic.com](https://console.anthropic.com/)):

```
LLM_BACKEND=api
ANTHROPIC_API_KEY=your-key-here
```

- **No key in this repository.** Each person uses their own key; model calls are billed to that key.
- **Without a `.env`:** the app uses the local `claude` CLI and your Claude Code login instead. This is the backend all numbers in this README were measured with.
- **Without either:** the page still opens and replays the recorded demo calls (set `VERCEL=1` to force this mode locally).
- **No microphone?** Press **▶ Watch a demo call**, or type your lines in the box under the transcript.
- **Stutter detector (optional):** train the model (`ml/train_block_detector.ipynb` on Colab, or `python ml/train_block_detector.py` on a GPU), put it in `ml/runs/block_detector/`, then run `python ml/serve_detector.py` (port 8766). The app shows "Block likelihood" and helps after 1.2 s when it is above the threshold. Without it, the app uses the silence timer only. Mic audio is kept only in memory (last 3 s) and never stored.

Model: `claude-opus-5-5`.

## Architecture

```
public/            browser app: speech recognition, TTS, stuck detection, UI
  app.js           call state machine (turns, silence timer, patience, auto-help)
  scenarios.js     demo scenarios + prep cards
  unfinished.js    rule of thumb: do the words so far look like half a sentence?
  demo-calls.json  calls recorded from the real app, replayed when there is no model backend
  audio/           voices for the three recorded calls (bank/, doctor/, landlord/)
api/health.js      tells the page whether live model calls are possible
api/turn.js        streams the other side's reply (NDJSON)
api/assist.js      Bridge's next line for the caller
api/end.js         closes the call's model sessions
lib/session.js     one long-lived streaming model session per role per call
lib/prompts.js     prompts for both roles
eval/              accuracy + end-to-end simulation scripts and results
scripts/ui_test.mjs   browser tests for every button and both modes
video/             demo video sources: slides, app capture script, build script
ml/train_block_detector.py   fine-tunes the stutter detector, with baselines (+ Colab notebook)
ml/operating_point.py        high-precision threshold + scores on clear-cut clips
ml/serve_detector.py         local inference server for the detector (/api/stutter proxies to it)
```

## Limitations and what we do not claim

- It is not tested with people who stammer yet. Whether it helps them on real calls is unknown.
- "Half a sentence" is decided by a small English word list. It can hold back a finished answer that ends on a word like "to", or send a fragment that ends on an ordinary word.
- Without the detector, stuck detection is a silence timer that cannot tell a stammer block from thinking time. The detector helps (test AUROC 0.83) but is far from perfect, was trained on podcast audio, and runs only locally (no hosted version).
- The model must not be used commercially (the SEP-28k annotations are CC BY-NC 4.0).
- Live transcription uses the browser's built-in speech recognition. On some browsers this uses a server-based recognition engine by default, so your audio is sent to a web service for recognition ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition)). Bridge itself keeps audio only in memory. We have not measured how well that recognition copes with stammered speech.
- The hosted demo is a recording, and live mode keeps each call's conversation in server memory, so it is meant to run locally, not on serverless hosting.
- The voices in the three recorded calls and in the demo video are synthetic (ElevenLabs). "Lisa" is a made-up caller, not a real person who stammers. A live call on your own machine uses the browser's built-in voice instead.
- Bridge speaks with a synthetic voice, and the other side hears that Bridge is an assistant. This is on purpose (honest disclosure), but some callers may not want it.
- There is no real telephony. A real product would need a phone-network bridge and consent from both sides.
- It does not treat or "fix" stammering, and it gives no medical advice.
