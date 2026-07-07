"""SQLite persistence for the paywall.

Reports are held server-side so locked sections never reach an unpaid
browser. Essay text itself is never persisted — only the generated report.
Everything auto-deletes after the unlock window ends.
"""

import json
import os
import secrets
import sqlite3
import time
import uuid

DB_PATH = os.environ.get("IVYBOT_DB", os.path.join(os.path.dirname(__file__), "ivybot.db"))
UNLOCK_DAYS = 60


def _conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """CREATE TABLE IF NOT EXISTS evaluations (
            id TEXT PRIMARY KEY,
            report TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            unlocked INTEGER NOT NULL DEFAULT 0,
            token TEXT
        )"""
    )
    conn.execute(
        """CREATE TABLE IF NOT EXISTS tokens (
            token TEXT PRIMARY KEY,
            created_at INTEGER NOT NULL,
            expires_at INTEGER NOT NULL
        )"""
    )
    return conn


def cleanup():
    """Drop expired tokens and any report past the retention window."""
    now = int(time.time())
    with _conn() as c:
        c.execute("DELETE FROM evaluations WHERE created_at < ?", (now - UNLOCK_DAYS * 86400,))
        c.execute("DELETE FROM tokens WHERE expires_at < ?", (now,))


def save_evaluation(report: dict, unlocked: bool = False, token: str | None = None) -> str:
    eid = uuid.uuid4().hex
    with _conn() as c:
        c.execute(
            "INSERT INTO evaluations (id, report, created_at, unlocked, token) VALUES (?, ?, ?, ?, ?)",
            (eid, json.dumps(report), int(time.time()), int(unlocked), token),
        )
    return eid


def get_evaluation(eid: str):
    with _conn() as c:
        row = c.execute("SELECT * FROM evaluations WHERE id = ?", (eid,)).fetchone()
    if not row:
        return None
    return {
        "id": row["id"],
        "report": json.loads(row["report"]),
        "unlocked": bool(row["unlocked"]),
        "token": row["token"],
    }


def token_expiry(token: str | None) -> int | None:
    """Return the expiry timestamp if the token is valid and current."""
    if not token:
        return None
    with _conn() as c:
        row = c.execute("SELECT expires_at FROM tokens WHERE token = ?", (token,)).fetchone()
    if row and row["expires_at"] > int(time.time()):
        return row["expires_at"]
    return None


def unlock_evaluation(eid: str) -> str | None:
    """Mark an evaluation paid; returns its (possibly pre-existing) token."""
    ev = get_evaluation(eid)
    if not ev:
        return None
    if ev["unlocked"] and ev["token"] and token_expiry(ev["token"]):
        return ev["token"]
    token = secrets.token_urlsafe(24)
    now = int(time.time())
    with _conn() as c:
        c.execute(
            "INSERT INTO tokens (token, created_at, expires_at) VALUES (?, ?, ?)",
            (token, now, now + UNLOCK_DAYS * 86400),
        )
        c.execute("UPDATE evaluations SET unlocked = 1, token = ? WHERE id = ?", (token, eid))
    return token
