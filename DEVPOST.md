# Devpost submission draft — Bridge

**Title:** Bridge — a call copilot for when words get stuck

**Tagline:** You talk. When a word gets stuck, Bridge holds the line and finishes it for you, using only what's on your prep card.

## Inspiration
Phone calls are still how you book a doctor, block a lost card or report a broken heater. For people who stammer, the hard part is often a few seconds of silence on one key word, not the whole call.
- 98% of people who stammer find it hard to phone businesses.
- On their last business call, 14% were hung up on.
- Only 36% of call-centre staff knew that a silence can be a stammer block. ([STAMMA, 2025](https://www.mynewsdesk.com/uk/stamma/pressreleases/uk-businesses-failing-in-their-duty-to-people-who-stammer-3410860))

In Germany, where I live, 36% of people (44% of 16–29 year-olds) have delayed a necessary call because of anxiety ([Bitkom, 2025](https://www.bitkom.org/Presse/Presseinformation/Angst-telefonieren-Anrufe-aufschieben)). As a non-native speaker, I know the moment when the word just doesn't come.

Most AI phone tools take the whole call off you. I wanted the opposite: you keep your own voice, and AI covers only the seconds when you get stuck.

## What it does
- **Prep card:** before the call, you fill in what it will need (name, date of birth, insurance, reason).
- **Your own voice:** you speak during the call, and your words appear live in the transcript.
- **Stutter detector:** a wav2vec2 model we fine-tuned on SEP-28k + FluencyBank listens to the last 3 seconds and shows how likely it is that you are in a block. When it is, Bridge helps after 1.2 s instead of waiting for the full silence timer.
- **Stuck detection:** if you go silent mid-turn, Bridge first says "One moment, please. I'm using a speech assistant." That buys time and keeps the other side from hanging up. Then it speaks the answer for you, or completes the sentence you had started.
- **Grounded only:** Bridge never makes up facts. If something is not on your card, it asks to come back to it.
- **Manual control:** buttons for "One moment" and "Say it for me", plus a box to type a line for Bridge to say.
- **Practice partner:** a simulated receptionist whose impatience you can set (1–3), with a patience bar that shows how close they are to hanging up.
- **No microphone needed to try it:** "▶ Watch a demo call" runs a whole call with a simulated caller who gets stuck on every second turn.
- **Hosted demo without an API key:** the public page replays three calls that were recorded from the real app (doctor, bank, landlord). Anyone can run live calls locally with their own Anthropic API key (see the README).

## How we built it
- **Browser:** Web Speech API for live transcription and speech synthesis.
  - A call state machine handles turns, the silence timer, patience, nudges and hang-ups.
  - While it speaks, it stops listening to avoid hearing itself.
- **Model:** Claude Opus 5.5 in two roles, the simulated other side and Bridge.
  - Each role keeps one long-lived streaming session per call.
  - The other side's reply streams into the transcript word by word and is spoken sentence by sentence. The first words arrive in about 1 second.
- **Prefetching:** Bridge's next line is prepared as soon as your turn starts, so it is ready the moment you get stuck.
- **Fine-tuning:** `facebook/wav2vec2-base` → 2-class (disfluent / fluent) on 3-second clips from SEP-28k + FluencyBank, split by podcast show so test speakers are unseen. Trained on a Colab T4 (3 epochs, ~4 min each), served locally by a small Python server that the browser calls twice a second with the last 3 s of mic audio (kept only in memory).
- **Half sentences:** speech recognition marks words as final at every pause, also mid-sentence. A small rule checks whether the words so far look unfinished ("my date of birth is"); if so, the turn is held back and Bridge completes it instead of sending half a sentence.
- **Evaluation:** automated scripts for the copilot's accuracy, for complete simulated calls, for the detector against baselines, and 16 browser tests that press every button.

## Evaluation
These are our own test cases and simulated calls, not a user study.

**Copilot accuracy (41 cases):**
- 28/28 correct facts (including 4 where the other side offers an option that fits the card).
- 5/5 starts of sentences completed as a whole sentence (e.g. "It's the th- th-").
- 13/13 questions about facts not on the card answered without making anything up.
- 0 replies with a number that was neither on the card nor in the question.
- Median time for one Bridge line: about 0.8 s.

**Browser tests (16):** headless Chrome presses every button and runs whole calls in both modes. Live speech-to-text itself is not covered: the tests use a scripted recogniser, because Chrome's own gave no transcript for a synthetic voice.

**End-to-end simulated calls (12 calls):** across 3 scenarios and 2 impatience levels, with the caller stuck on 50% or 100% of turns:
- 12/12 calls reached their goal.
- Bridge spoke 42 lines.
- None contained a number that was neither on the card nor said by the other side.

**Stutter detector (test set: 5,929 clips from 3 shows never seen in training):**

| | Precision | Recall | F1 | AUROC |
|---|---|---|---|---|
| Longest pause (what a silence timer sees) | 0.340 | 0.882 | 0.491 | 0.525 |
| Energy/pause features + logistic regression | 0.344 | 0.872 | 0.493 | 0.561 |
| Fine-tuned wav2vec2-base (used in the app) | 0.689 | 0.629 | 0.658 | 0.831 |
| **Fine-tuned WavLM Large** | **0.766** | **0.695** | **0.729** | **0.884** |

Train / validation / test F1: 0.838 / 0.742 / 0.652 for wav2vec2-base and 0.848 / 0.809 / 0.729 for WavLM Large, so the larger model over-fits less. The app uses wav2vec2-base because WavLM Large takes ~2.2 s per clip on a laptop CPU, against ~0.3 s. All of this was measured on podcast audio, not phone calls.

## Challenges
- **Latency:** each reply took about 6 s at first, far too slow for a phone call. Keeping one streaming model session open per call and speaking sentence by sentence brought it to about 1 s to the first word.
- **Not guessing:** early versions said things like "I don't have my last name in front of me". We rewrote the missing-fact behaviour and added eval cases for it.
- **Pushing the score up honestly:** we wanted higher numbers but did not mix speakers between train and test. A precision-0.9 threshold left recall at 0.37 on new shows. Training only on clear-cut clips looked better, but only because the test got easier. A larger model (WavLM Large) was the change that really helped (F1 0.658 → 0.729).
- **Out of memory on Colab:** the first full run was killed in epoch 3 (12 GB RAM). Storing audio as float16 and freeing the raw table fixed it.
- **A bug the demo could not show:** the demo caller never went through real speech recognition. A test with a scripted recogniser showed that half a sentence ("my full name is") was sent as a finished turn, so Bridge never stepped in. That is the exact moment Bridge exists for. It is fixed and now has a test.
- **Grading honestly:** our first grader flagged "9:30" as made up, but Bridge was repeating the slot the receptionist had offered. We fixed the grader rather than the numbers.

## Accomplishments that we're proud of
- **Nothing made up:** in 41 test cases and in the 42 lines Bridge spoke across 12 simulated calls, no reply contained a number that was not on the card or said by the other side.
- **Fast enough for a call:** the first words of a reply now arrive in about 1 s, down from about 6 s.
- **Better than a silence timer on unseen speakers:** F1 0.658 for the model in the app against 0.491 for the longest-pause baseline, and 0.729 with WavLM Large.
- **Anyone can try it:** no microphone and no API key are needed for the recorded demo, and 16 browser tests press every button.
- **We kept the numbers that did not flatter us:** the train / validation / test gap and the limits of the test data are in the write-up.

## What we learned
- **A better score can come from an easier test.** Splitting by podcast show, so that test speakers are new, changed which ideas really helped.
- **"Final" in speech recognition does not mean the sentence is finished.** A pause in the middle of a sentence looks the same as the end of a turn unless you check the words.
- **A demo path can hide a bug in the real path.** The half-sentence bug only appeared once a test went through the recogniser code.
- **Latency is a design problem, not only a model problem.** Open sessions, streaming and preparing Bridge's line ahead of time mattered more than anything else.
- **Check the grader before blaming the model.** One of our "invented number" failures was the grader's mistake.

## What's next
- Test with people who stammer, and with stammering organisations, before claiming any benefit.
- Measure the detector on phone-quality audio and with people who stammer.
- Make WavLM Large fast enough for live use (quantisation or distillation), and run it in the browser so no local server is needed.
- Bridge real calls, with consent and a clear disclosure to the other side.

## Built with
Claude (Opus 5.5), JavaScript, Node.js, Web Speech API, Python, PyTorch, Hugging Face Transformers (wav2vec2, WavLM), Google Colab, ElevenLabs (voices for the demo)

## Notes for the form (not part of the text)
- Paste-ready copy of this text (table as a list, form fields marked): `Desktop/Bridge_Devpost.txt`, written 2026-12-06.
- Demo video: https://youtu.be/5xUrvTInauY (file: `video/bridge_demo.mp4`; captions: `video/bridge_demo.srt`). Voices are synthetic (ElevenLabs).
- Screenshots: `video/build/app_live.png`, `video/build/app_mid.jpg`, `video/build/app_done.png`.
- Repository link: https://github.com/gracelee087/bridge-call-copilot
- Demo link: https://bridge-call-copilot.vercel.app — the hosted page is a recorded demo with no API key. Live calls run locally with the visitor's own key.
