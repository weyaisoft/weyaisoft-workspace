"""The voice (REQ-0044; docs/reference/overlay-buttons/voice.md): Kokoro reads text aloud inside the HUD's own process,
on the processor only.

  models.py   the pinned model files (store.voices records) and their download (scripts/get_kokoro.py)
  rules.py    what is read and how (store.speech_rules): displayed words, their UK spoken forms, sentences
  engine.py   Kokoro on onnxruntime's CPU provider, loaded when first needed and kept warm; word timing
  audio.py    speakers: Windows audio devices played from this process, and a screen page's output (the boundary)
  speech.py   the one speech queue: sentences made ahead while one plays, Stop, tries, Speak off
  panel.py    the speaking panel (hud.voice) and the Voice page's live rows and controls
"""
