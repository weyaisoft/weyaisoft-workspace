# The voice (Kokoro, speakers, the speech queue, karaoke)

Not one button but the feature behind three: Mute on the Notifications dock ([mute-the-voice.md](mute-the-voice.md)),
the bell's chime is not it ([bell.md](bell.md)), and the Voice group of Settings ([settings.md](settings.md)).
REQ-0044 is the HUD requirement; REQ-0045 (interruptions, quiet times, the TV remote) and REQ-0042 (routes) build on
it and are separate requirements.

Read from `D:\Projects\Synapse_Overlay` at master `885a329` (2026-11-16 15:10 GMT), later than the other files here
(`eccb6d3`); the voice files did not change between the two. Paths are relative to that repo.

## 1. What the owner sees and does

- Answers are read aloud on the PC's default output (his headset) in a British voice (Isabella), sentence by
  sentence, numbers, sums, dates and times said the UK way, code, links, paths, tables, ids and emoji never read
  ("There's code on screen." where a code block or table is skipped).
- While anything is being said a small panel shows on the PC: what is being read (the sentence) and where (which
  speaker, sentence n of m), with Stop. Its x hides it until the next item. Every screen showing the Feed has a bar
  above it with Stop (and the remote's keys, REQ-0045).
- Settings, Voice: Speak; Try it (type a sentence, pick a speaker, play; its words light up as they are said); the
  voice picker (54 voices with accent, gender and grade, best first) and a blend of up to four by share, each with
  Play alone; language, speed, volume, pauses, smooth long answers; the model file (full or half size); what gets
  read; pronunciations, each with Hear it; word highlight (mode, style, follow); speakers, each with Test, and a test
  sentence; runs on (threads, pronouncer); diagnostics (model file and pin, word timing, versions) and recent sentence
  times; a state pill (ready, loads with the first sentence, or why it cannot load).
- Mute on the Notifications dock turns Speak off: what is being said stops; nothing more is read.
- A screen can be the speaker: its page plays the sentences itself (one tap to allow sound on Android) and lights
  the words from its own audio clock.

## 2. Behaviour

### Model files

```
PINS (models.py:20-30), the kokoro-onnx release model-files-v1.1:
  kokoro-v1.0.onnx       325_505_369 bytes  sha256 beb0d184...f0df3a   voice-model v1.0-fp32 ("Full")
  kokoro-v1.0.fp16.onnx  163_527_961 bytes  sha256 f3a290d3...77ac96   voice-model v1.0-fp16 ("Half size")
  voices-v1.0.bin         28_214_398 bytes  sha256 bca610b8...f1fbf7d  the voices file both models use
  the int8 file is left out: about 8 times slower on this PC (models.py:9-10)

check(path, pin) (models.py:52-62): missing -> "X is not in <folder>; run scripts/get_kokoro.py"
                                   size differs -> "X is N bytes, not the pinned M"   (size first: no hashing)
                                   sha differs  -> "X is not the pinned file (sha256 abcd...)"
timed(path) (models.py:65-72): open the ONNX on CPUExecutionProvider only; true when an output is named "duration"
fetch(dest, name) (models.py:75-100): download into a scratch file in dest, refuse as soon as it grows past the pin,
  refuse a size or digest mismatch, refuse a model without "duration", then os.replace onto dest/name;
  the scratch file is always removed
```

### Engine (one sentence in, sound and word times out)

```
Engine(folder) (engine.py:91-106): kokoro None until first needed; g2p cache per (pronouncer, lang);
  words' sounds cache, most 4000 (CACHE_MOST, engine.py:38); failed (why it last could not load); made (last 5)

problem(model) (engine.py:109-117): check() the model's file and the voices file; first reason or None
load(model, threads) (engine.py:144-162), under the engine lock:
  already loaded with (model, threads) -> it
  problem -> failed = why; raise ModelError
  session = onnxruntime InferenceSession(file, intra_op = threads, inter_op = 1, CPU provider only) (119-125)
  kokoro = Kokoro.from_session(session, voices file)                                     (127-129)
  kokoro.has_timings false -> failed; ModelError "reports no word timing"                  (155-157)
  clear the sounds cache; warm with create_timed("Ready.", bf_isabella, en-gb)             (159-160)
  emit "Kokoro loaded"
g2p(pronouncer, lang) (engine.py:131-142):
  espeak -> misaki's EspeakFallback(british = lang == en-gb) alone
  misaki -> spaCy's en_core_web_sm must be installed (never downloaded: ModelError otherwise);
            misaki en.G2P(trf False, british, fallback espeak)
sounds(spoken, settings) (engine.py:165-187): one displayed word's spoken form ->
  pronunciation row for it (case-insensitive unless match_case; brackets and trailing marks kept) (227-241):
    phonemes set -> those phonemes;  else say_as -> that respelling (hyphens dropped, lower case) through g2p
  else g2p(spoken); keep only characters in kokoro's vocab (and spaces); cached (LRU, 4000)
style(parts) (engine.py:189-198): voice-voice rows -> one voice's style table, or tables summed by weight/total;
  ids the model lacks dropped; none left -> bf_isabella
synth(words, settings) (engine.py:200-219):
  load(voice-model, voice-runtime.threads)
  under the lock (misaki and espeak-ng are not thread-safe):
    phonemes, spans = join(each word's sounds)   # single spaces; a full stop added if no end mark (75-88)
    none -> empty clip
    audio, rate, timings = create_timed(phonemes, style, speed, lang, is_phonemes, trim,
                                        sentence_pause, clause_pause, continuous = voice-flow)
    made += {at, said, chars, seconds to make}
  words = map_timings(spans, phonemes, timings)  (55-72): each timing matched to the next phoneme character equal to
    it (a batch join's space has none); a word = (index, start of its first sound, end of its last), 3 decimals
  -> Clip(24 kHz mono float32, words)
```

### Speech rules (what is read and how)

```
load() (rules.py:47-62): speech_rules.json checked by schemas/voice-speech-rules.v1; every skip pattern and
  edges.line_marks compiled; any failure -> RulesError, so the voice says why and reads nothing (rules.py:4-6)
say(core) (rules.py:128-161), first match wins, UK forms from the rules file:
  abbreviation (e.g. -> for example) | unit after a number (326 MB -> megabytes) | money (£4.50 -> four pounds fifty;
  £3k -> three thousand pounds) | date d/m/y or ISO (the twelfth of November twenty twenty-six) | time (14:00 ->
  fourteen hundred, 9:05 -> nine oh five, 3:00 pm -> three p m) | percent (per cent) | multiplier (3x -> three times)
  | ordinal | range (3-5 -> three to five) | number with unit | year 1100..2099 (num2words year) | number (decimals
  digit by digit) | a symbol alone (& -> and) | else said as written
words(text, skip, say_skipped, normalise) (rules.py:183-219): each run of non-space characters is one displayed word
  (index, offsets, line break before it) - the unit karaoke lights;
  a word inside a skipped span (code, links, paths, tables, ids, emoji patterns over the whole text) is silent,
  except the first word of a span whose pattern has `say` speaks that ("There's code on screen.") once;
  a line's opening # or list mark is silent; Markdown marks stripped; an abbreviation can take its full stop back;
  spoken form = lead brackets + say(core) + trailing punctuation (the pronouncer hears commas and stops);
  a silent word's punctuation joins the word before
sentences(words) (rules.py:227-253): end at a word ending . ! ? or … (not an abbreviation) when the next starts with a
  capital, digit, quote or bracket (or nothing follows), with no bracket open; or at a line break with no bracket
  open. A sentence with fewer than 2 spoken words joins the next (the last joins the one before). Sentences with
  nothing spoken are dropped.
```

### Voice catalogue

```
voices.json (54 voices; 9 languages by id prefix) checked by schemas/voice-catalogue.v1 (catalogue.py:23-32)
options(language) (catalogue.py:43-49): English voices only, the setting's language first, best grade first
  (A, A-, B+ ... F, none last); each with accent, gender, grade as columns
an id the catalogue lacks still plays if the model has it (catalogue.py:5-6)
```

### Speakers

```
speaker id: pc-default | device:<Windows output name> | screen:<name> | tablet | phone | tv   (audio.py:4-6)
devices() (audio.py:63-72): SoundCard (WASAPI shared, in process, no window); default first
Devices (audio.py:75-111): read every 10 s on its own thread; a failed read said once per reason, keeps the last list
DeviceOutput(speaker) (audio.py:134-175): find it (missing -> SpeakerError); open a player at 24 kHz, 2 channels
  when the device has them, buffer 0.1 s; play(audio, stop) hands 0.05 s pieces (CHUNK_S) and checks stop() before
  each, so Stop is heard within one piece; close() drops what is buffered; any device failure -> SpeakerError
PageOutput (audio.py:178-203): plays nothing; waits each clip's length (+1.5 s before the first, PAGE_LAG_S) while
  the screen's page plays the same clips; stop ends the wait at once
wav(audio) (audio.py:206-217): 16-bit PCM mono WAV for a page's <audio>
```

### The speech queue (one queue for everything)

```
DEFAULTS (speech.py:76-85); SPEAKER row defaults lead_first_ms 150, lead_next_ms 0, volume 100, sync_ms 0 (86)
Item(text, speaker, settings) (speech.py:111-167): words and sentences from rules; opening only -> first
  fallback_sentences; the speaker's row (else defaults); gain = voice-volume/100 * row volume/100
  sound(n) = row's lead silence (first: lead_first_ms, later: lead_next_ms) + clip * gain, clipped to [-1, 1]
request(said) (speech.py:219-236): a route's speech request for a complete entry (REQ-0042):
  voice-on off -> delivery skipped, nothing queued
  route when not_quiet in quiet hours / not_video over video, not urgent -> skipped           (REQ-0042, REQ-0045)
  what: spoken | summary | full text | else the opening sentences of the text
say(text, speaker) (252-254): a plain sentence queued at the end
attempt(text, speaker, change) (257-270): a try from the Voice page: settings changed for it alone (one voice);
  it replaces a try still playing or waiting; it cuts in (the playing item pauses to the front at its sentence and
  carries on after); said in quiet hours and over video
stop(by) (389-403): the playing item interrupted (its output closed), every waiting item dropped; logged with by
threads (194-198): maker, player, watcher
maker (522-557): makes the sentence playing if not made, then up to AHEAD = 2 sentences past it, into the next items;
  a sentence that cannot be made is kept as its exception and said once in the log
player (559-656): picks the first waiting item; a screen speaker no page shows now, a speaker Windows lacks or a
  device that fails -> the item is skipped, said once per reason, never a crash; per sentence: wait for its clip,
  play lead + sound, then the sentence pause (not after the last); after the item between_entries_s of silence
now() (707-723): what is being said: item, speaker, sentence n of m, the sentence's words, when its sound began
  (epoch, after its lead, plus the speaker's sync_ms) and each word's [index, start, end]
tried() (272-297): the last try for the Try it strip: its words' times over every sentence made, when it began,
  first words in (asked -> first sound), length
page(targets) / clip(item, n, targets) (725-786): a screen's state (speaking, the PC's clock, the karaoke setting,
  the sentence being said with its words' times, and when it is the speaker, its clips) and one clip as WAV
interruptions (heard, tick, hold, seek, voice-my-input, voice-arrivals, voice-when; interrupt.py): REQ-0045
```

### The speaking panel and Stop

```
VoicePanel (panel.py:28-78), key io-voice:
  speech changed -> nothing playing, or the playing item is the one the owner closed it on -> close it
                 -> else show header "voice", sub "<where> · sentence n of m", the sentence (300 characters most,
                    … after), and Stop
  where(speaker) (17-25): pc-default "This PC's default output", device:<n> -> n, screen:<n> -> "Screen n",
                          tablet/phone/tv -> "Every tablet" ...
  Stop -> speech.stop("the PC's Stop"): "stopped" or "nothing to stop"
  x -> hidden until the next item starts; lost by the host -> drawn again at the next change
screen page (screens/page/screen.js:465-500): while speaking a bar above the Feed: "Speaking" / "Speaking here",
  sentence n of m, Stop (stops this page's sound at once and every speaker); "Tap to allow sound" when the browser
  held a clip back; the clips played one after another from /screen/voice (552-579)
```

### Karaoke

```
words lit from real word timing (screen.js:24-30, karaoke.js:1-23):
  this screen is the speaker -> its own audio clock: t = audio.currentTime - clip lead - sync_ms
  else -> the PC's play clock: t = (PC now as seen from the page) - said.started (already shifted by sync_ms)
  at(words, t): the last spoken word whose sound has started
voice-karaoke: mode word | sentence | off; style light_up | underline | marker; follow (keep the word in view unless
  the owner scrolled in the last 4 s); colours are the theme's speech tokens (unspoken, spoken, current, marker, done)
```

### Voice page (Settings, Voice)

```
VoicePage (cogpage.py:39-165):
  state pill: ready ("Ready on the processor") | failed ("Not ready: <why>") | idle ("Loads with the first sentence")
  diagnostics: Model file (name, MB), SHA-256 (first 12, "matches pinned" once loaded), Word timing, Voices file
    (count), Runtime (kokoro-onnx and onnxruntime versions), Pronouncer (misaki version, language)
  timings: the last 5 sentences made: time, seconds to make, characters, what was said
  Try it: its sentence (placeholder "Morning. The build finished and two tests need a look.") on its speaker;
  a blend row's Play alone / a picker voice's Play: the Try it sentence in that voice alone
  a pronunciation row's Hear it: the word said its way
  a speaker row's Test: the test sentence ("Testing this speaker: one, two, three, four, five.") on that speaker,
    its highlight shifted by its sync_ms
  every try goes through speech.attempt (cuts in, said in quiet hours and over video); the window is drawn again when
    a try starts and ends so its words light
```

### Mute, Speak and agents

```
Mute (attention.py:447-455): voice-on = not voice-on; off -> speech.stop("the bell's dock")
voice_set(on?, volume?) (agent_tools.py:122-133, service.py:632-638, scope control): set through the registry;
  on false -> speech.stop("voice_set by <agent>"); replies set, on, volume
voice-on off while nothing stops it directly (Settings' Speak): new items are skipped (speech.py:225-227); an item
  already playing plays on - see the difference noted below
```

### Settings (overlay-settings.v1.schema.json, the voice group)

```
voice-on        Speak, default true
voice-voice     1-4 rows {voice (^[abjzefhip][fm]_[a-z]+$), weight 5-100 step 5}, default bf_isabella 100
voice-language  en-gb | en-us, default en-gb
voice-speed     0.5-2.0 step 0.05, default 1.0
voice-volume    10-150 step 5 %, default 80
voice-pauses    sentence_s 0-2 step .05 (0.25), clause_s 0-1 step .05 (0.1), between_entries_s 0-5 step .25 (0.75)
voice-flow      default false
voice-model     v1.0-fp32 | v1.0-fp16, default v1.0-fp32
voice-reading   fallback_sentences 1-10 (2), skip (code,links,paths,tables,ids,emoji), say_skipped true, normalise true
voice-pronunciation up to 20 rows {word, say_as, phonemes, match_case}; default Synapse SIGH-naps, T3 tee three
voice-karaoke   mode word|sentence|off (word), style light_up|underline|marker (light_up), follow true
voice-speakers  up to 8 rows {speaker, lead_first_ms 0-2000 step 50 (150), lead_next_ms (0), volume 10-150 (100),
                sync_ms -1000..1000 step 10 (0)}; speakers not listed use the first row
voice-runtime   threads 1-32 (8), pronouncer misaki | espeak (misaki)
```

## 3. Sources

- Code: every step above carries file:line in `synapse_overlay/voice/`, `screens/page/screen.js`,
  `screens/page/karaoke.js`, `attention.py`, `agent_tools.py`, `service.py`, `main.py:401-414` (the wiring).
- Pins: checked against the release's own published digests (GitHub API, release `model-files-v1.1`, 2026-11-17):
  all three match `models.py:21-28`.
- Packages: `requirements.txt:59-118` (kokoro-onnx 0.6.1, onnxruntime 1.32.0, misaki 0.9.4 without its extra,
  spaCy 3.8.18 with en_core_web_sm 3.8.0 pinned by hash, espeakng-loader 0.2.4, phonemizer 3.4.0, num2words 0.5.14,
  SoundCard 0.4.6).
- Settings words and ranges: `schemas/overlay-settings.v1.schema.json` (`voice-*` and `$defs` voice_part,
  voice_pauses, voice_reading, pronunciation, voice_karaoke, voice_speaker, voice_runtime; the voice group's cards
  and shows).
- Project memory (synapse-hud): decisions overlay-reference, stores, button-state-look. REQ-0044, REQ-0045, REQ-0042,
  REQ-0029 in `PRD/prd.json`.

Where the code and REQ-0044 differ:

1. Speak off from Settings: the overlay stops what is being said only from Mute and voice_set; REQ-0044 says off
   "stops what is being said". The HUD stops on any change of Speak to off (it watches the setting), which meets both.
2. REQ-0044 says each speaker "has a test sentence"; the overlay has one test sentence for all speakers and a Test
   per speaker row. The HUD follows the code: one test sentence, a Test per row.
3. voice-runtime.device ("cpu") is in the overlay's defaults but not its schema; the HUD has no device field: CPU only
   (REQ-0044's graphics-card option stays off until proven; the owner, 2026-11-17: no GPU at all for now).

4. A speaker with no voice-speakers row: the overlay's code gives it the row defaults (`speech.py:128-129`), while
   REQ-0044 and the overlay's own schema description say it uses the first row. The HUD uses the first row.
5. A try while Speak is off: the overlay's `attempt` does not look at voice-on, so a try still plays; REQ-0044 says off
   "reads nothing anywhere". The HUD refuses the try and says "Speak is off: turn it on to hear a try".

None needs the owner's choice: in each, REQ-0044 is explicit and the HUD follows it.

## 4. What the HUD does not have yet

Had before this port: Speak (`voice_on`) and the Mute key flipping it (mute-the-voice.md); theme speech colours
(REQ-0029, `kind.theme` speech component); quiet hours (Attention); the screens' pages with a Feed tab that says the
feed is off.

Built by this port (branch hud/voice):

- The voices store (`store.voices`): 54 `voice` records and the three pinned `voice_model` records (file, release
  URL, size, SHA-256, label, note); the speech rules store (`store.speech_rules`, one `speech_rules` record, checked
  by its kind's schema, patterns compiled at load: a failing record makes the voice say why and read nothing).
- `scripts/get_kokoro.py`: downloads each pinned file into its own folder under `runtime/models/kokoro/`, refused
  unless its size and SHA-256 match the record (and a model has the duration output).
- `synapse_hud/core/voice/`: models, rules, engine (Kokoro on onnxruntime's CPU provider only, loaded when first
  needed, kept warm), audio (the device boundary: SoundCard outputs and a screen page's output, substituted in tests),
  speech (the one queue: made ahead, Stop within one 50 ms piece, speaker leads and volume, skips said once, a try
  cutting in and the paused item carrying on, Speak off however set stopping everything), service (the running parts,
  voice_set, the capabilities) and panel (the speaking panel and the Voice page's live rows).
- The speaking panel: the dock `hud.voice` (shown when opened, under the Notifications dock) of two texts and a Stop
  button whose behaviour runs `voice.stop`; it opens while speech plays, says where and which sentence and the
  sentence, and its x hides it until the next item. Built from the existing dock, text and button kinds.
- Every voice-* setting above as a HUD-wide setting (`voice_*`) declared on `kind.setting` and a row in Settings,
  Voice; the voice and the model file chosen from the store's records (English voices only, by `options_from.match`),
  speakers from Windows' outputs now (`options_live: speakers`); Try it (`voice_try`: sentence and speaker) with Play,
  the test sentence (`voice_test`); Play alone, Hear it and Test as row controls; Speak's state, Try it's last try,
  the model file's diagnostics and recent sentence times as status lines. Words and controls are `config.voice`.
- `voice_set` (tool record, no ask: `action:voice_set` allowed for agents and providers) and the capabilities
  `voice.say` and `voice.stop`.
- The screens' `voice_stop` act stops all speech (it was refused as "the voice is off").
- Each word's times in the sentence playing and the play clock (`Speech.now()`, `Speech.tried()`), and each sentence
  as WAV for a screen's page (`Speech.clip()`): the data karaoke and a screen speaker read.

Still missing, each needing something the HUD does not have:

- Reading entries aloud: there are no streams, entries or routes (REQ-0042). `Speech.request()` takes a route's
  request when they come.
- The Feed (screens' Feed tab is "off"): no Stop bar above it, no karaoke on entries, no Read aloud.
- A screen as the speaker: needs the Feed's page to play the clips and say it is listening; until then a screen
  speaker's item is skipped ("no page of screen:<name> is showing now").
- Karaoke lighting words on the PC: the Try it row says what the last try did (state, speaker, first words in,
  length); lighting each word as it is said needs a drawn element the settings window does not have.
- REQ-0045: interruptions by the owner's input, arrivals, quiet times and the TV remote.
