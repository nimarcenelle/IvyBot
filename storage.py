"""Persistence for the paywall: Firebase (Cloud Firestore) or SQLite.

Reports are held server-side so locked sections never reach an unpaid
browser. Essay text itself is never persisted — only the generated report.
Everything expires after the unlock window ends.

Backend selection (automatic):
  - Firestore: FIREBASE_SERVICE_ACCOUNT (path to a service-account key file,
    or the raw JSON itself) or GOOGLE_APPLICATION_CREDENTIALS is set.
  - SQLite: neither is set — zero-config local fallback (firstread.db).

The two backends implement the same four functions; app.py doesn't know
which one it's talking to.
"""

import json
import os
import secrets
import sqlite3
import time
import uuid

UNLOCK_DAYS = 60

_FIREBASE_CRED = os.environ.get("FIREBASE_SERVICE_ACCOUNT", "").strip()
USE_FIRESTORE = bool(_FIREBASE_CRED or os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip())

_db = None


def _firestore():
    global _db
    if _db is None:
        import firebase_admin
        from firebase_admin import credentials, firestore

        if _FIREBASE_CRED:
            if _FIREBASE_CRED.lstrip().startswith("{"):
                cred = credentials.Certificate(json.loads(_FIREBASE_CRED))
            else:
                cred = credentials.Certificate(_FIREBASE_CRED)
            firebase_admin.initialize_app(cred)
        else:
            firebase_admin.initialize_app()  # GOOGLE_APPLICATION_CREDENTIALS
        _db = firestore.client()
    return _db


def _retention_cutoff() -> int:
    return int(time.time()) - UNLOCK_DAYS * 86400


# --------------------------------------------------------------------------
# Firestore backend
# --------------------------------------------------------------------------

def _fs_save_evaluation(report, unlocked, token):
    eid = uuid.uuid4().hex
    _firestore().collection("evaluations").document(eid).set({
        "report": json.dumps(report),
        "created_at": int(time.time()),
        "unlocked": bool(unlocked),
        "token": token,
    })
    return eid


def _fs_get_evaluation(eid):
    snap = _firestore().collection("evaluations").document(eid).get()
    if not snap.exists:
        return None
    doc = snap.to_dict()
    if doc.get("created_at", 0) < _retention_cutoff():
        return None
    return {
        "id": eid,
        "report": json.loads(doc["report"]),
        "unlocked": bool(doc.get("unlocked")),
        "token": doc.get("token"),
    }


def _fs_token_expiry(token):
    snap = _firestore().collection("tokens").document(token).get()
    if snap.exists and snap.to_dict().get("expires_at", 0) > int(time.time()):
        return snap.to_dict()["expires_at"]
    return None


def _fs_unlock_evaluation(eid):
    db = _firestore()
    ev = _fs_get_evaluation(eid)
    if not ev:
        return None
    if ev["unlocked"] and ev["token"] and _fs_token_expiry(ev["token"]):
        return ev["token"]
    token = secrets.token_urlsafe(24)
    now = int(time.time())
    db.collection("tokens").document(token).set({
        "created_at": now,
        "expires_at": now + UNLOCK_DAYS * 86400,
    })
    db.collection("evaluations").document(eid).update({"unlocked": True, "token": token})
    return token


def _fs_cleanup():
    # Best-effort sweep; for volume, add a Firestore TTL policy on
    # evaluations.created_at / tokens.expires_at instead.
    try:
        db = _firestore()
        now = int(time.time())
        expired = db.collection("evaluations").where("created_at", "<", _retention_cutoff()).limit(200).get()
        for snap in expired:
            snap.reference.delete()
        stale = db.collection("tokens").where("expires_at", "<", now).limit(200).get()
        for snap in stale:
            snap.reference.delete()
    except Exception:
        pass  # cleanup must never break an evaluation


# --------------------------------------------------------------------------
# SQLite backend (zero-config local fallback)
# --------------------------------------------------------------------------

DB_PATH = os.environ.get("FIRSTREAD_DB", os.path.join(os.path.dirname(__file__), "firstread.db"))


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


def _sq_save_evaluation(report, unlocked, token):
    eid = uuid.uuid4().hex
    with _conn() as c:
        c.execute(
            "INSERT INTO evaluations (id, report, created_at, unlocked, token) VALUES (?, ?, ?, ?, ?)",
            (eid, json.dumps(report), int(time.time()), int(unlocked), token),
        )
    return eid


def _sq_get_evaluation(eid):
    with _conn() as c:
        row = c.execute("SELECT * FROM evaluations WHERE id = ?", (eid,)).fetchone()
    if not row or row["created_at"] < _retention_cutoff():
        return None
    return {
        "id": row["id"],
        "report": json.loads(row["report"]),
        "unlocked": bool(row["unlocked"]),
        "token": row["token"],
    }


def _sq_token_expiry(token):
    with _conn() as c:
        row = c.execute("SELECT expires_at FROM tokens WHERE token = ?", (token,)).fetchone()
    if row and row["expires_at"] > int(time.time()):
        return row["expires_at"]
    return None


def _sq_unlock_evaluation(eid):
    ev = _sq_get_evaluation(eid)
    if not ev:
        return None
    if ev["unlocked"] and ev["token"] and _sq_token_expiry(ev["token"]):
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


def _sq_cleanup():
    with _conn() as c:
        c.execute("DELETE FROM evaluations WHERE created_at < ?", (_retention_cutoff(),))
        c.execute("DELETE FROM tokens WHERE expires_at < ?", (int(time.time()),))


# --------------------------------------------------------------------------
# Public interface
# --------------------------------------------------------------------------

def save_evaluation(report: dict, unlocked: bool = False, token: str | None = None) -> str:
    return _fs_save_evaluation(report, unlocked, token) if USE_FIRESTORE else _sq_save_evaluation(report, unlocked, token)


def get_evaluation(eid: str):
    return _fs_get_evaluation(eid) if USE_FIRESTORE else _sq_get_evaluation(eid)


def token_expiry(token: str | None):
    if not token:
        return None
    return _fs_token_expiry(token) if USE_FIRESTORE else _sq_token_expiry(token)


def unlock_evaluation(eid: str):
    return _fs_unlock_evaluation(eid) if USE_FIRESTORE else _sq_unlock_evaluation(eid)


def cleanup():
    _fs_cleanup() if USE_FIRESTORE else _sq_cleanup()
