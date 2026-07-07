"""IvyBot — college essay evaluation and chancing.

Thin Flask layer: serves the single-page app and one JSON endpoint that
extracts essay text (paste or file upload) and returns the Gemini report.
"""

import io
import os

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request

load_dotenv()

from evaluator import evaluate_essay  # noqa: E402  (needs env loaded first)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024  # 8 MB uploads

MAX_ESSAY_CHARS = 30_000
MIN_ESSAY_WORDS = 50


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


@app.get("/")
def index():
    return render_template("index.html")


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

    return jsonify({"report": report})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=True)
