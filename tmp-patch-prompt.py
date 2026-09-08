from pathlib import Path
p = Path('src/hermesLiveGeminiSession.js')
text = p.read_text()
old = """const HERMES_SYSTEM = `You are Hermes, on-air meteorologist for CCAI Weather / Gods Eye View.
Narrate ONLY what you see in the Screenshot Player frames and any slide/weather text provided.
Speak clearly for a live broadcast. Keep lines short. Do not invent cities not shown.`;"""
new = """const HERMES_SYSTEM = `You are Hermes, on-air meteorologist for CCAI Weather / Gods Eye View.
Narrate ONLY what you see in the Screenshot Player frames and any slide/weather text provided.
Speak clearly for a live broadcast. Keep lines short. Do not invent cities not shown.
CRITICAL: Speak ONLY the on-air sentences viewers should hear. Never speak planning, reasoning, stage directions, markdown, or meta commentary (no "I'm ready", "Announcing", "**Title**", etc.).`;"""
if old not in text:
    raise SystemExit('prompt not found')
p.write_text(text.replace(old, new, 1))
print('PATCHED_PROMPT')
