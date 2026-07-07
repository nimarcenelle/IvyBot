# IvyBot

A college application essay evaluator. Students paste or upload their Common App /
supplemental essay plus their academic profile, and IvyBot benchmarks the essay
against admitted-student writing at four tiers of selectivity (Ivy/T10, T25, T50,
flagship), gives directional chancing, and returns a professional improvement
report — scorecard, strengths/weaknesses, line-level edits, and a prioritized
revision plan.

Powered by Google's Gemini API.

## Setup

```bash
# 1. Install dependencies
pip install -r requirements.txt

# 2. Add your Gemini API key
cp .env.example .env
# then edit .env and paste your key into GEMINI_API_KEY

# 3. Run
python app.py
# open http://localhost:5000
```

## Production

```bash
gunicorn -w 2 -b 0.0.0.0:8000 app:app
```

## Notes

- Never commit `.env` — it's already in `.gitignore`.
- Model defaults to `gemini-2.5-flash`; set `GEMINI_MODEL` in `.env` to change it
  (e.g. `gemini-2.5-pro` for higher-quality reports at higher cost).
- Uploads support `.pdf`, `.docx`, and `.txt`.
