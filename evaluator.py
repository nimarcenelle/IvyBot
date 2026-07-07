"""Gemini-backed essay evaluation.

Builds the admissions-reader prompt, calls the Gemini API, and returns the
parsed report dict. All Gemini specifics live here so app.py stays a thin
HTTP layer.
"""

import json
import os
import re

from google import genai
from google.genai import types

MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")

TIERS = [
    "Ivy League / Top 10",
    "Top 25",
    "Top 50",
    "State Flagship / Top 100",
]

SYSTEM_INSTRUCTION = """\
You are a veteran college admissions consultant and former application reader
at a highly selective university. You have read thousands of Common App and
supplemental essays from applicants who were ultimately admitted to — and
rejected from — schools across every tier of selectivity.

Your job: evaluate one applicant's essay (plus whatever academic profile they
provide) the way a professional reader would, benchmark it honestly against
the essays of admitted students at different tiers of schools, and produce a
rigorous, actionable improvement report.

Ground rules:
- Be honest and calibrated, not flattering. Most essays are average; say so
  when true. A student is better served by candor than comfort.
- Never invent facts about the applicant. If profile data is missing, judge
  what you have and note the gap.
- Chancing is directional, never a promise. Essays and stats are only part of
  a holistic process.
- Quote the applicant's actual sentences when giving line-level feedback.
- Write in a professional, warm-but-direct register — a paid consultant's
  written report, not a chatbot reply.
- Output plain text inside all JSON strings: no markdown, no ** or * emphasis
  markers, no bullet syntax. The report is rendered by a UI, not a markdown
  viewer.
"""

# The exact JSON shape the model must return. Kept as a prompt contract
# (rather than an SDK schema object) so it is easy to evolve and works across
# google-genai versions; parsing below is defensive regardless.
REPORT_FORMAT = """\
Return ONLY a JSON object with exactly this structure:

{
  "overall_score": <integer 0-100, calibrated so 50 = median applicant essay at a selective school, 85+ = typical admit at Ivy/T10>,
  "verdict_headline": "<one blunt sentence summarizing where this essay stands>",
  "summary": "<2-3 paragraph executive summary of the essay's current standing, written to the student>",
  "dimensions": [
    {"name": "Narrative & Structure", "score": <0-10>, "comment": "<2-3 sentences>"},
    {"name": "Voice & Authenticity", "score": <0-10>, "comment": "<2-3 sentences>"},
    {"name": "Depth of Reflection", "score": <0-10>, "comment": "<2-3 sentences>"},
    {"name": "Originality & Memorability", "score": <0-10>, "comment": "<2-3 sentences>"},
    {"name": "Writing Mechanics & Craft", "score": <0-10>, "comment": "<2-3 sentences>"},
    {"name": "Prompt Responsiveness", "score": <0-10>, "comment": "<2-3 sentences>"}
  ],
  "tier_benchmarks": [
    {
      "tier": "Ivy League / Top 10",
      "percentile_vs_admits": <integer 0-100: where this essay falls relative to essays of ADMITTED students at this tier>,
      "verdict": "<'Above typical admit' | 'At typical admit' | 'Approaching typical admit' | 'Below typical admit'>",
      "comparison": "<2-3 sentences: concretely, what admitted essays at this tier do that this one does or does not>"
    },
    {"tier": "Top 25", ...same fields...},
    {"tier": "Top 50", ...same fields...},
    {"tier": "State Flagship / Top 100", ...same fields...}
  ],
  "chancing": [
    {
      "tier": "Ivy League / Top 10",
      "assessment": "<'High Reach' | 'Reach' | 'Possible' | 'Target' | 'Likely'>",
      "note": "<1-2 sentences combining essay quality with the academic profile provided>"
    },
    {"tier": "Top 25", ...}, {"tier": "Top 50", ...}, {"tier": "State Flagship / Top 100", ...}
  ],
  "strengths": ["<specific strength, with reference to the essay>", "... 3-5 items"],
  "weaknesses": ["<specific weakness, with reference to the essay>", "... 3-5 items"],
  "line_edits": [
    {
      "quote": "<exact short excerpt from the essay>",
      "issue": "<what's wrong or underpowered here>",
      "suggestion": "<concrete rewrite direction or example>"
    }
    // 4-8 items, ordered by impact
  ],
  "action_plan": [
    {"priority": 1, "title": "<short imperative>", "detail": "<2-4 sentences of concrete instruction>"}
    // 3-6 items, priority ascending, highest-impact first
  ],
  "target_school_notes": "<if the student listed target schools, 1 short paragraph mapping this report onto that list; otherwise empty string>"
}
"""


def _profile_block(profile: dict) -> str:
    labels = [
        ("gpa", "GPA"),
        ("tests", "Test scores"),
        ("rigor", "Course rigor"),
        ("major", "Intended major"),
        ("activities", "Activities & leadership"),
        ("awards", "Awards & honors"),
        ("schools", "Target schools"),
    ]
    lines = [f"- {label}: {profile[key].strip()}" for key, label in labels if profile.get(key, "").strip()]
    return "\n".join(lines) if lines else "(none provided)"


def evaluate_essay(essay_text: str, essay_prompt: str, profile: dict) -> dict:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "paste-your-key-here":
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Copy .env.example to .env and paste your Gemini API key."
        )

    user_prompt = f"""\
ESSAY PROMPT THE STUDENT IS ANSWERING:
{essay_prompt.strip() or "(not specified — infer from the essay)"}

APPLICANT ACADEMIC PROFILE:
{_profile_block(profile)}

THE ESSAY ({len(essay_text.split())} words):
---
{essay_text.strip()}
---

Evaluate this essay and produce the full report.

{REPORT_FORMAT}
"""

    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model=MODEL,
        contents=user_prompt,
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_INSTRUCTION,
            response_mime_type="application/json",
            temperature=0.4,
        ),
    )
    return _parse_report(response.text)


def _parse_report(raw: str) -> dict:
    """Parse the model's JSON, tolerating code fences or stray prose."""
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL).strip()
    try:
        report = json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.DOTALL)
        if not match:
            raise RuntimeError("The model returned an unreadable report. Please try again.")
        report = json.loads(match.group(0))
    if not isinstance(report, dict) or "overall_score" not in report:
        raise RuntimeError("The model returned an incomplete report. Please try again.")
    return report
