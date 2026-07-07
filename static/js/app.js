(function () {
  const CONFIG = window.FIRSTREAD || { paywall: false, price: "$15", unlockDays: 60 };

  const form = document.getElementById("eval-form");
  const essayText = document.getElementById("essay_text");
  const fileInput = document.getElementById("essay_file");
  const fileName = document.getElementById("file-name");
  const wordCount = document.getElementById("word-count");
  const submitBtn = document.getElementById("submit-btn");
  const loading = document.getElementById("loading");
  const loadingMsg = document.getElementById("loading-msg");
  const errorBox = document.getElementById("error-box");
  const reportWrap = document.getElementById("report-wrap");
  const reportEl = document.getElementById("report");
  const sampleBanner = document.getElementById("sample-banner");

  const LOADING_LINES = [
    "Reading your essay the way an admissions officer would…",
    "Benchmarking against admitted-student essays by tier…",
    "Scoring narrative, voice, and depth of reflection…",
    "Writing your line edits and revision plan…",
  ];
  let loadingTimer = null;

  /* ---------- Unlock token persistence ---------- */

  function saveToken(token, expiresAt) {
    if (!token) return;
    try {
      localStorage.setItem("firstread_token", token);
      localStorage.setItem("firstread_token_exp", String(expiresAt || 0));
    } catch (e) { /* private mode */ }
  }
  function activeToken() {
    try {
      const token = localStorage.getItem("firstread_token");
      const exp = Number(localStorage.getItem("firstread_token_exp") || 0);
      if (token && exp * 1000 > Date.now()) return token;
    } catch (e) { /* private mode */ }
    return null;
  }

  /* ---------- Form interactions ---------- */

  essayText.addEventListener("input", () => {
    const words = essayText.value.trim().split(/\s+/).filter(Boolean).length;
    wordCount.textContent = words + " words";
  });

  fileInput.addEventListener("change", () => {
    fileName.textContent = fileInput.files.length ? fileInput.files[0].name : "";
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideError();
    reportWrap.hidden = true;

    if (!essayText.value.trim() && !fileInput.files.length) {
      showError("Please paste your essay or upload a file.");
      return;
    }

    submitBtn.disabled = true;
    loading.hidden = false;
    startLoadingLines();
    loading.scrollIntoView({ behavior: "smooth", block: "center" });

    try {
      const fd = new FormData(form);
      const token = activeToken();
      if (token) fd.append("unlock_token", token);

      const res = await fetch("/api/evaluate", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Something went wrong. Please try again.");
      }
      if (data.paid) {
        if (data.token) saveToken(data.token, data.expires_at);
        showReport(data.report, { sample: false, paid: true, expiresAt: data.expires_at });
      } else {
        showReport(data.report, {
          sample: false,
          paid: false,
          evalId: data.id,
          price: data.price || CONFIG.price,
          teaser: data.teaser || {},
        });
      }
    } catch (err) {
      showError(err.message || "Something went wrong. Please try again.");
    } finally {
      submitBtn.disabled = false;
      loading.hidden = true;
      stopLoadingLines();
    }
  });

  /* ---------- Checkout ---------- */

  async function startCheckout(evalId, button) {
    button.disabled = true;
    button.textContent = "Opening secure checkout…";
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ evaluation_id: evalId }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Checkout failed. Please try again.");
      window.location.href = data.url;
    } catch (err) {
      button.disabled = false;
      button.textContent = "Unlock full report — " + (CONFIG.price || "$15");
      showError(err.message);
    }
  }

  /* ---------- Post-checkout / URL state ---------- */

  (async function handleUrlState() {
    const params = new URLSearchParams(location.search);
    const eid = params.get("report");
    const token = params.get("token");
    if (params.get("payment_failed")) {
      showError("Payment didn't complete. You haven't been charged — you can try again from your report.");
    }
    if (eid && token) {
      try {
        const res = await fetch("/api/report/" + encodeURIComponent(eid) + "?token=" + encodeURIComponent(token));
        const data = await res.json();
        if (res.ok && data.report) {
          saveToken(data.token, data.expires_at);
          showReport(data.report, { sample: false, paid: true, expiresAt: data.expires_at });
        } else {
          showError(data.error || "Couldn't load that report.");
        }
      } catch (e) {
        showError("Couldn't load that report. Please try again.");
      }
    }
    if ([...params.keys()].length) {
      history.replaceState({}, "", location.pathname);
    }
  })();

  /* ---------- Sample report ---------- */

  function openSample(e) {
    if (e) e.preventDefault();
    if (!window.SAMPLE_REPORT) return;
    hideError();
    showReport(window.SAMPLE_REPORT, { sample: true, paid: true });
  }
  ["nav-sample", "hero-sample", "how-sample"].forEach((id) => {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener("click", openSample);
  });

  /* ---------- Helpers ---------- */

  function startLoadingLines() {
    let i = 0;
    loadingMsg.textContent = LOADING_LINES[0];
    loadingTimer = setInterval(() => {
      i = (i + 1) % LOADING_LINES.length;
      loadingMsg.textContent = LOADING_LINES[i];
    }, 4000);
  }
  function stopLoadingLines() {
    clearInterval(loadingTimer);
  }

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.hidden = false;
    errorBox.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function hideError() {
    errorBox.hidden = true;
  }

  // Models sometimes emit markdown emphasis despite instructions; render it
  // as a leading <strong> label when shaped like "**Label**: text", otherwise
  // strip the markers.
  function richText(node, raw) {
    const text = String(raw == null ? "" : raw);
    const labeled = text.match(/^\*\*(.+?)\*\*:?\s*(.*)$/s);
    if (labeled) {
      const strong = document.createElement("strong");
      strong.textContent = labeled[1] + ": ";
      node.appendChild(strong);
      node.appendChild(document.createTextNode(labeled[2].replace(/\*\*?/g, "")));
    } else {
      node.textContent = text.replace(/\*\*?/g, "");
    }
    return node;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) richText(node, text);
    return node;
  }

  function section(index, title) {
    const sec = el("div", "report-section");
    const h2 = el("h2");
    h2.appendChild(el("span", "index", index));
    h2.appendChild(document.createTextNode(title));
    sec.appendChild(h2);
    return sec;
  }

  function badgeClass(text) {
    const t = (text || "").toLowerCase();
    if (t.includes("above") || t.includes("at typical") || t.includes("likely") || t.includes("target")) return "badge good";
    if (t.includes("approaching") || t.includes("possible")) return "badge mid";
    return "badge low";
  }

  function ordinal(n) {
    n = Math.round(Number(n) || 0);
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function fmtDate(unixSeconds) {
    if (!unixSeconds) return "";
    return new Date(unixSeconds * 1000).toLocaleDateString(undefined, {
      month: "long", day: "numeric", year: "numeric",
    });
  }

  /* ---------- Report rendering ---------- */

  function showReport(r, opts) {
    renderReport(r, opts);
    sampleBanner.hidden = !opts.sample;
    reportWrap.hidden = false;
    reportWrap.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderReport(r, opts) {
    reportEl.innerHTML = "";

    // Masthead with animated score
    const masthead = el("div", "report-masthead");
    const dial = el("div", "score-dial");
    const score = Math.max(0, Math.min(100, Number(r.overall_score) || 0));
    dial.style.setProperty("--pct", 0);
    const num = el("div", "num", "0");
    dial.appendChild(num);
    dial.appendChild(el("div", "of", "OF 100"));
    masthead.appendChild(dial);

    const mastText = el("div");
    mastText.appendChild(el("p", "report-kicker", "Evaluation Report"));
    mastText.appendChild(el("p", "verdict", r.verdict_headline || ""));
    if (opts.paid && !opts.sample && opts.expiresAt && CONFIG.paywall) {
      mastText.appendChild(el("p", "unlock-chip", "✓ Unlocked — free re-evaluations until " + fmtDate(opts.expiresAt)));
    }
    masthead.appendChild(mastText);
    reportEl.appendChild(masthead);

    const start = performance.now();
    (function tick(now) {
      const t = Math.min(1, (now - start) / 900);
      const eased = 1 - Math.pow(1 - t, 3);
      const val = Math.round(score * eased);
      num.textContent = String(val);
      dial.style.setProperty("--pct", val);
      if (t < 1) requestAnimationFrame(tick);
    })(start);

    // I. Summary
    if (r.summary) {
      const sec = section("I.", "Executive Summary");
      const wrap = el("div", "summary-text");
      String(r.summary).split(/\n{2,}|\n/).filter(Boolean).forEach((p) => wrap.appendChild(el("p", null, p)));
      sec.appendChild(wrap);
      reportEl.appendChild(sec);
    }

    // II. Dimensions
    if (Array.isArray(r.dimensions) && r.dimensions.length) {
      const sec = section("II.", "Essay Scorecard");
      r.dimensions.forEach((d) => {
        const dim = el("div", "dimension");
        const head = el("div", "dim-head");
        head.appendChild(el("span", "dim-name", d.name));
        head.appendChild(el("span", "dim-score", (d.score ?? "–") + " / 10"));
        dim.appendChild(head);
        const bar = el("div", "bar");
        const fill = el("div", "bar-fill");
        fill.style.width = "0%";
        bar.appendChild(fill);
        dim.appendChild(bar);
        dim.appendChild(el("p", "dim-comment", d.comment || ""));
        sec.appendChild(dim);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            fill.style.width = Math.max(0, Math.min(10, Number(d.score) || 0)) * 10 + "%";
          })
        );
      });
      reportEl.appendChild(sec);
    }

    // Paywall gate: unpaid reports stop here.
    if (!opts.paid) {
      reportEl.appendChild(buildPaywall(opts));
      return;
    }

    // III. Tier benchmarks
    if (Array.isArray(r.tier_benchmarks) && r.tier_benchmarks.length) {
      const sec = section("III.", "How You Compare to Admitted Students");
      r.tier_benchmarks.forEach((t) => {
        const row = el("div", "tier-row");
        const left = el("div");
        left.appendChild(el("div", "tier-name", t.tier));
        if (t.percentile_vs_admits != null) {
          left.appendChild(el("div", "pctile", ordinal(t.percentile_vs_admits) + " percentile vs. admits"));
        }
        row.appendChild(left);
        const mid = el("div");
        mid.appendChild(el("span", badgeClass(t.verdict), t.verdict || "—"));
        row.appendChild(mid);
        row.appendChild(el("p", "tier-note", t.comparison || ""));
        sec.appendChild(row);
      });
      reportEl.appendChild(sec);
    }

    // IV. Chancing
    if (Array.isArray(r.chancing) && r.chancing.length) {
      const sec = section("IV.", "Directional Chancing");
      r.chancing.forEach((c) => {
        const row = el("div", "tier-row");
        row.appendChild(el("div", "tier-name", c.tier));
        const mid = el("div");
        mid.appendChild(el("span", badgeClass(c.assessment), c.assessment || "—"));
        row.appendChild(mid);
        row.appendChild(el("p", "tier-note", c.note || ""));
        sec.appendChild(row);
      });
      reportEl.appendChild(sec);
    }

    // V. Strengths & weaknesses
    if ((r.strengths || []).length || (r.weaknesses || []).length) {
      const sec = section("V.", "Strengths & Weaknesses");
      const grid = el("div", "sw-grid");
      const s = el("div", "strengths");
      s.appendChild(el("h3", null, "What's working"));
      const sUl = el("ul");
      (r.strengths || []).forEach((item) => sUl.appendChild(el("li", null, item)));
      s.appendChild(sUl);
      const w = el("div", "weaknesses");
      w.appendChild(el("h3", null, "What's holding it back"));
      const wUl = el("ul");
      (r.weaknesses || []).forEach((item) => wUl.appendChild(el("li", null, item)));
      w.appendChild(wUl);
      grid.appendChild(s);
      grid.appendChild(w);
      sec.appendChild(grid);
      reportEl.appendChild(sec);
    }

    // VI. Line edits
    if (Array.isArray(r.line_edits) && r.line_edits.length) {
      const sec = section("VI.", "Line-Level Feedback");
      r.line_edits.forEach((le) => {
        const item = el("div", "line-edit");
        item.appendChild(el("blockquote", null, "“" + String(le.quote || "").replace(/\*\*?/g, "") + "”"));
        const issue = el("p", "edit-issue");
        issue.appendChild(el("span", "edit-label", "Issue"));
        richText(issue.appendChild(document.createElement("span")), le.issue || "");
        item.appendChild(issue);
        const fix = el("p", "edit-fix");
        fix.appendChild(el("span", "edit-label", "Suggestion"));
        richText(fix.appendChild(document.createElement("span")), le.suggestion || "");
        item.appendChild(fix);
        sec.appendChild(item);
      });
      reportEl.appendChild(sec);
    }

    // VII. Action plan
    if (Array.isArray(r.action_plan) && r.action_plan.length) {
      const sec = section("VII.", "Your Revision Plan");
      r.action_plan.forEach((a, i) => {
        const item = el("div", "action-item");
        item.appendChild(el("div", "action-num", String(a.priority || i + 1)));
        const body = el("div");
        body.appendChild(el("h3", null, a.title || ""));
        body.appendChild(el("p", null, a.detail || ""));
        item.appendChild(body);
        sec.appendChild(item);
      });
      reportEl.appendChild(sec);
    }

    // VIII. Target school notes
    if (r.target_school_notes) {
      const sec = section("VIII.", "Notes on Your School List");
      sec.appendChild(el("p", "target-notes", r.target_school_notes));
      reportEl.appendChild(sec);
    }

    // End-of-report CTA
    const cta = el("div", "report-cta");
    if (opts.sample) {
      cta.appendChild(el("h2", null, "That's what you'll get. Now run yours."));
      cta.appendChild(el("p", null, "Your score and scorecard are free, no account needed. About a minute."));
      const go = el("a", "btn btn-gold", "Evaluate my essay — free");
      go.href = "#evaluate";
      cta.appendChild(go);
    } else {
      cta.appendChild(el("h2", null, "Revise, then run it again."));
      const sub = CONFIG.paywall && opts.expiresAt
        ? "Re-evaluations of your drafts are free until " + fmtDate(opts.expiresAt) + " — apply the plan above and come back."
        : "The fastest way to improve: apply the plan above, then re-evaluate your next draft.";
      cta.appendChild(el("p", null, sub));
      const print = el("button", "btn btn-ghost-light", "Print / save as PDF");
      print.type = "button";
      print.addEventListener("click", () => window.print());
      const again = el("a", "btn btn-gold", "Evaluate my revision");
      again.href = "#evaluate";
      cta.appendChild(print);
      cta.appendChild(again);
      const upsell = el("p", "upsell", "Want a professional editor to work this plan with you? ");
      const mail = document.createElement("a");
      mail.href = "mailto:marcenelle25@gmail.com?subject=FirstRead%20essay%20editing";
      mail.textContent = "Get in touch →";
      upsell.appendChild(mail);
      cta.appendChild(upsell);
    }
    reportEl.appendChild(cta);
  }

  /* ---------- Paywall card ---------- */

  function buildPaywall(opts) {
    const teaser = opts.teaser || {};
    const card = el("div", "paywall");

    const blur = el("div", "paywall-blur");
    blur.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 3; i++) {
      const row = el("div", "pw-row");
      row.appendChild(el("span", "pw-chip"));
      row.appendChild(el("span", "pw-line"));
      blur.appendChild(row);
    }
    card.appendChild(blur);

    const body = el("div", "paywall-body");
    body.appendChild(el("p", "report-kicker", "The rest of your report is ready"));
    body.appendChild(el("h2", null, "Unlock the part that tells you what to do about it."));

    const list = el("ul", "paywall-list");
    [
      "How you compare to admitted students at all four tiers",
      "Directional chancing for your academic profile",
      "Strengths and weaknesses, called out specifically",
      (teaser.line_edits ? teaser.line_edits + " line-level edits" : "Line-level edits") + " quoting your actual sentences",
      (teaser.action_plan ? "A " + teaser.action_plan + "-step" : "A prioritized") + " revision plan for your next draft",
    ].forEach((item) => list.appendChild(el("li", null, item)));
    body.appendChild(list);

    const btn = el("button", "btn btn-gold btn-lg", "Unlock full report — " + (opts.price || CONFIG.price));
    btn.type = "button";
    btn.addEventListener("click", () => startCheckout(opts.evalId, btn));
    body.appendChild(btn);

    body.appendChild(el("p", "paywall-sub",
      "One-time payment · Unlimited re-evaluations of your revisions for " + CONFIG.unlockDays +
      " days · Secure checkout via Stripe"));
    card.appendChild(body);
    return card;
  }
})();
