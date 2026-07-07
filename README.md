# FirstRead

A college application essay evaluator. Students paste or upload their Common App /
supplemental essay plus their academic profile, and FirstRead benchmarks the essay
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

## Paywall

Freemium: the score, verdict, summary, and scorecard are always free; the rest
of the report (benchmarks, chancing, line edits, revision plan) is a one-time
unlock per essay that includes 60 days of free re-evaluations. Locked sections
are withheld server-side — they never reach an unpaid browser.

- **Off (default):** no config → everything free.
- **On:** set `STRIPE_SECRET_KEY` in `.env` (test keys work; price via
  `PRICE_CENTS`, default $15). Payment is verified server-side against the
  Stripe Checkout session — no webhooks needed.
- **Local testing:** set `PAYMENT_MODE=mock` (and no Stripe key) to fake the
  checkout redirect.

## Storage

Reports (never essay text) are held only for the 60-day unlock window:

- **Firebase / Cloud Firestore (production):** set `FIREBASE_SERVICE_ACCOUNT`
  in `.env` to a service-account key path or its raw JSON. Collections used:
  `evaluations` and `tokens`. Optionally add Firestore TTL policies on
  `evaluations.created_at` and `tokens.expires_at`; the app also sweeps
  expired docs best-effort.
- **SQLite (local fallback):** with no Firebase config, a local `firstread.db`
  (gitignored) is used automatically — no setup needed for dev.

## Notes

- Never commit `.env` — it's already in `.gitignore`.
- Model defaults to `gemini-2.5-flash`; set `GEMINI_MODEL` in `.env` to change it
  (e.g. `gemini-2.5-pro` for higher-quality reports at higher cost).
- Uploads support `.pdf`, `.docx`, and `.txt`.
