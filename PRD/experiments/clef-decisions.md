<!-- trace: BRN-0013 BRN-0017 BRN-0018 BRN-0021 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0033 BRN-0034 BRN-0035 BRN-0037 BRN-0040 REQ-0049 -->
# Clef as a decision capsule: first test

Run on 2026-10-27, UK time (GMT), because owner asked where Clef, a decision model, could help Capsuleer (BRN-0040).
Clef takes a state and typed questions (a choice from named options, a score, or a yes/no) and returns
probabilities rather than text. The test asked whether it picks the same answers as our usual model, and how fast.

## Set-up

- **Cases:** 47 single-step decisions from Capsuleer's own work, each with its right answer written before any model
  ran: 20 command-bar requests (which capsule runs, or `none`, or `clarify` when the request is too vague), 12 tickets
  (which seat, `either`, or the lead) and 15 actions (does the lead need owner's approval, under the project's rules).
- **Clef-flash** (Q8_0, 9,657,260,192 bytes, already on this PC) and **Clef 27B** (Q4_K_M, 17,652,432,960 bytes, from
  `bartowski/Cloudflare_clef-GGUF`, SHA-256 `f1e2cc7f…3cebb`, matching Hugging Face's published hash), each served by
  llama.cpp b11451 (Vulkan) on the RX 7900 XTX, booked through InterChat, through its `/v1/systemone` endpoint.
- **Sol:** GPT-6.1 Sol at low effort through `codex exec` (read-only, structured output, four at a time).
- The kit and every answer are in `clef-decisions.zip`: `clef-test/` holds `cases.py`, the two runners and the result
  files, and `model-bench/bench.py` is the `codex exec` helper the Sol runner uses. Extract it into `temp/` and run
  from `temp/clef-test`: `python run_clef.py LABEL URL` against a Clef server, `python run_sol.py EFFORT` for Sol.

## Results

| Model | Command bar | Ticket routing | Approval | Total | Typical time per answer |
|---|---|---|---|---|---|
| Clef-flash | 17/20 | 7/12 | 14/15 | 38/47 | 0.15–0.23 s |
| Clef 27B | 19/20 | 12/12 | 15/15 | 46/47 | 0.46–0.78 s |
| Sol (low) | 20/20 | 12/12 | 15/15 | 47/47 | 4.2–4.7 s |

Times are the median per family. Sol's include starting `codex exec` and used 725,088 input tokens over the 47
questions (about 15,400 each, nearly all fixed overhead); Clef's are local and free.

- **Clef 27B's one miss** was "undo that" with nothing to undo: it said `none` (0.45) where the right answer was to
  ask. Its probabilities were useful: answering only when its top choice reached 0.6 gave 42 answers, all right, and
  handed 5 up. A second run gave the same answers and the same probabilities.
- **Clef-flash** picked a capsule for all three vague requests instead of asking, put five seat-specific tickets down
  as `either`, and said a new paid cloud service needed no approval. At a 0.8 threshold it answered 33, all right.

## What this shows, and what it doesn't

- Clef 27B matches Sol on short, single-step choices with stated options, in a sixth to a tenth of the time and at
  no token cost, and its confidence separates its right answers from its doubtful ones on this set.
- Flash is not good enough for routing or approval; it is fine for clear command-bar requests only.
- 47 cases written by the lead, run once (27B twice), are a first look, not a measurement of real use. Real
  command-bar traffic, longer states and multi-step decisions are untested. Clef 27B takes most of the 7900 XTX
  (21,000 MiB booked).

## Where it fits

1. **Command bar intent** (BRN-0035): which capsule a typed request means, fast enough to update as the user types,
   asking back when confidence is low.
2. **A check that can only escalate:** a fast first pass on agent actions that flags ones needing a person. It never
   approves anything on its own.

Either way its output is an outside input, recorded with the run like any other model answer (decision `gpu_use`);
logic never calls it, so replays stay exact. Ticket routing works but happens a few times a day, so Sol's cost
there is too small to be worth replacing.
