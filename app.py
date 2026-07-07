"""FirstRead — college essay evaluation and chancing.

Flask layer: serves the single-page app, the evaluation endpoint, and the
Stripe paywall flow. Locked report sections are withheld server-side until
payment — they never reach an unpaid browser.

Payment modes (chosen automatically from env):
  - stripe: STRIPE_SECRET_KEY is set → real Stripe Checkout
  - mock:   PAYMENT_MODE=mock → fake checkout for local testing
  - off:    neither → paywall disabled, full reports are free
"""

import io
import os

from dotenv import load_dotenv
from flask import Flask, jsonify, redirect, render_template, request

load_dotenv()

import storage  # noqa: E402
from evaluator import evaluate_essay  # noqa: E402  (needs env loaded first)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024  # 8 MB uploads

MAX_ESSAY_CHARS = 30_000
MIN_ESSAY_WORDS = 50

PRICE_CENTS = int(os.environ.get("PRICE_CENTS", "1500"))
STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "").strip()
if STRIPE_SECRET_KEY:
    PAYMENT_MODE = "stripe"
elif os.environ.get("PAYMENT_MODE", "").strip().lower() == "mock":
    PAYMENT_MODE = "mock"
else:
    PAYMENT_MODE = "off"

FREE_KEYS = ("overall_score", "verdict_headline", "summary", "dimensions")
LOCKED_KEYS = (
    "tier_benchmarks",
    "chancing",
    "strengths",
    "weaknesses",
    "line_edits",
    "action_plan",
    "target_school_notes",
)


def _price_label() -> str:
    dollars = PRICE_CENTS / 100
    return f"${dollars:.0f}" if dollars == int(dollars) else f"${dollars:.2f}"


def _extract_file_text(file_storage) -> str:
    name = (file_storage.filename or "").lower()
    data = file_storage.read()
    if name.endswith(".pdf"):
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        return "\n".join(page.extract_text() or "" for page in reader.pages)
    if name.endswith(".docx"):
        import docx

        document = docx.Document(io.BytesIO(data))
        return "\n".join(p.text for p in document.paragraphs)
    if name.endswith(".txt"):
        return data.decode("utf-8", errors="replace")
    raise ValueError("Unsupported file type. Upload a .pdf, .docx, or .txt file.")


def _free_view(report: dict) -> dict:
    return {k: report[k] for k in FREE_KEYS if k in report}


@app.get("/")
def index():
    return render_template(
        "index.html",
        paywall=PAYMENT_MODE != "off",
        price=_price_label(),
        unlock_days=storage.UNLOCK_DAYS,
    )


@app.post("/api/evaluate")
def api_evaluate():
    essay_text = (request.form.get("essay_text") or "").strip()

    upload = request.files.get("essay_file")
    if not essay_text and upload and upload.filename:
        try:
            essay_text = _extract_file_text(upload).strip()
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        except Exception:
            return jsonify({"error": "Could not read that file. Try pasting the essay text instead."}), 400

    if not essay_text:
        return jsonify({"error": "Please paste your essay or upload a file."}), 400
    if len(essay_text.split()) < MIN_ESSAY_WORDS:
        return jsonify({"error": f"That looks too short to evaluate — please submit at least {MIN_ESSAY_WORDS} words."}), 400
    if len(essay_text) > MAX_ESSAY_CHARS:
        return jsonify({"error": "Essay is too long. Please submit one essay at a time (under ~5,000 words)."}), 400

    profile = {
        key: (request.form.get(key) or "")
        for key in ("gpa", "tests", "rigor", "major", "activities", "awards", "schools")
    }
    essay_prompt = (request.form.get("essay_prompt") or "").strip()

    try:
        report = evaluate_essay(essay_text, essay_prompt, profile)
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 502
    except Exception:
        app.logger.exception("Evaluation failed")
        return jsonify({"error": "The evaluation service hit an unexpected error. Please try again."}), 502

    if PAYMENT_MODE == "off":
        return jsonify({"paid": True, "report": report})

    storage.cleanup()
    token = (request.form.get("unlock_token") or "").strip() or None
    expiry = storage.token_expiry(token)
    if expiry:
        # Returning customer within their unlock window: re-runs are free.
        eid = storage.save_evaluation(report, unlocked=True, token=token)
        return jsonify({"paid": True, "id": eid, "token": token, "expires_at": expiry, "report": report})

    eid = storage.save_evaluation(report)
    return jsonify({
        "paid": False,
        "id": eid,
        "price": _price_label(),
        "report": _free_view(report),
        "locked_sections": list(LOCKED_KEYS),
        "teaser": {
            "line_edits": len(report.get("line_edits") or []),
            "action_plan": len(report.get("action_plan") or []),
        },
    })


@app.post("/api/checkout")
def api_checkout():
    if PAYMENT_MODE == "off":
        return jsonify({"error": "Payments are not enabled."}), 400
    data = request.get_json(silent=True) or {}
    eid = (data.get("evaluation_id") or "").strip()
    ev = storage.get_evaluation(eid)
    if not ev:
        return jsonify({"error": "That evaluation has expired. Please run it again."}), 404
    if ev["unlocked"] and storage.token_expiry(ev["token"]):
        return jsonify({"url": f"/?report={eid}&token={ev['token']}"})

    if PAYMENT_MODE == "mock":
        return jsonify({"url": f"/unlock?mock=1&eid={eid}"})

    import stripe

    stripe.api_key = STRIPE_SECRET_KEY
    session = stripe.checkout.Session.create(
        mode="payment",
        line_items=[{
            "quantity": 1,
            "price_data": {
                "currency": "usd",
                "unit_amount": PRICE_CENTS,
                "product_data": {
                    "name": "FirstRead Full Evaluation Report",
                    "description": f"Complete report plus unlimited re-evaluations for {storage.UNLOCK_DAYS} days.",
                },
            },
        }],
        metadata={"eid": eid},
        success_url=request.host_url.rstrip("/") + f"/unlock?eid={eid}&session_id={{CHECKOUT_SESSION_ID}}",
        cancel_url=request.host_url.rstrip("/") + f"/?canceled=1&report={eid}",
    )
    return jsonify({"url": session.url})


@app.get("/unlock")
def unlock():
    eid = (request.args.get("eid") or "").strip()
    if not storage.get_evaluation(eid):
        return redirect("/?expired=1")

    if PAYMENT_MODE == "mock" and request.args.get("mock"):
        token = storage.unlock_evaluation(eid)
        return redirect(f"/?report={eid}&token={token}")

    if PAYMENT_MODE == "stripe":
        import stripe

        stripe.api_key = STRIPE_SECRET_KEY
        session_id = request.args.get("session_id", "")
        try:
            session = stripe.checkout.Session.retrieve(session_id)
        except Exception:
            return redirect("/?payment_failed=1")
        if session.get("payment_status") == "paid" and session.get("metadata", {}).get("eid") == eid:
            token = storage.unlock_evaluation(eid)
            return redirect(f"/?report={eid}&token={token}")
        return redirect("/?payment_failed=1")

    return redirect("/")


@app.get("/api/report/<eid>")
def api_report(eid):
    ev = storage.get_evaluation(eid)
    token = (request.args.get("token") or "").strip()
    if not ev:
        return jsonify({"error": "That report has expired. Please run your essay again."}), 404
    expiry = storage.token_expiry(token)
    if not (ev["unlocked"] and token and token == ev["token"] and expiry):
        return jsonify({"error": "This report hasn't been unlocked."}), 403
    return jsonify({"paid": True, "id": eid, "token": token, "expires_at": expiry, "report": ev["report"]})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=True)
