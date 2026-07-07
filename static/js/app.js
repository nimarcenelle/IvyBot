(function () {
  const form = document.getElementById("eval-form");
  const essayText = document.getElementById("essay_text");
  const fileInput = document.getElementById("essay_file");
  const fileName = document.getElementById("file-name");
  const wordCount = document.getElementById("word-count");
  const submitBtn = document.getElementById("submit-btn");
  const loading = document.getElementById("loading");
  const loadingMsg = document.getElementById("loading-msg");
  const errorBox = document.getElementById("error-box");
  const reportEl = document.getElementById("report");

  const LOADING_LINES = [
    "Reading your essay the way an admissions officer would…",
    "Benchmarking against admitted-student essays by tier…",
    "Scoring narrative, voice, and depth of reflection…",
    "Drafting your improvement plan…",
  ];
  let loadingTimer = null;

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
    reportEl.hidden = true;

    if (!essayText.value.trim() && !fileInput.files.length) {
      showError("Please paste your essay or upload a file.");
      return;
    }

    submitBtn.disabled = true;
    loading.hidden = false;
    startLoadingLines();
    loading.scrollIntoView({ behavior: "smooth", block: "center" });

    try {
      const res = await fetch("/api/evaluate", {
        method: "POST",
        body: new FormData(form),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Something went wrong. Please try again.");
      }
      renderReport(data.report);
      reportEl.hidden = false;
      reportEl.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      showError(err.message || "Something went wrong. Please try again.");
    } finally {
      submitBtn.disabled = false;
      loading.hidden = true;
      stopLoadingLines();
    }
  });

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

  /* ---------- Report rendering ---------- */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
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

  function renderReport(r) {
    reportEl.innerHTML = "";

    // Masthead
    const masthead = el("div", "report-masthead");
    const dial = el("div", "score-dial");
    const score = Math.max(0, Math.min(100, Number(r.overall_score) || 0));
    dial.style.setProperty("--pct", score);
    dial.appendChild(el("div", "num", String(score)));
    dial.appendChild(el("div", "of", "OF 100"));
    masthead.appendChild(dial);

    const mastText = el("div");
    mastText.appendChild(el("p", "report-kicker", "Evaluation Report"));
    mastText.appendChild(el("p", "verdict", r.verdict_headline || ""));
    masthead.appendChild(mastText);
    reportEl.appendChild(masthead);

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
        fill.style.width = Math.max(0, Math.min(10, Number(d.score) || 0)) * 10 + "%";
        bar.appendChild(fill);
        dim.appendChild(bar);
        dim.appendChild(el("p", "dim-comment", d.comment || ""));
        sec.appendChild(dim);
      });
      reportEl.appendChild(sec);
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
        item.appendChild(el("blockquote", null, "“" + (le.quote || "") + "”"));
        const issue = el("p", "edit-issue");
        issue.appendChild(el("span", "edit-label", "Issue"));
        issue.appendChild(document.createTextNode(le.issue || ""));
        item.appendChild(issue);
        const fix = el("p", "edit-fix");
        fix.appendChild(el("span", "edit-label", "Suggestion"));
        fix.appendChild(document.createTextNode(le.suggestion || ""));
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

    // Actions
    const actions = el("div", "report-actions");
    const printBtn = el("button", "ghost-btn", "Print / Save as PDF");
    printBtn.type = "button";
    printBtn.addEventListener("click", () => window.print());
    const againBtn = el("button", "ghost-btn", "Evaluate a Revision");
    againBtn.type = "button";
    againBtn.addEventListener("click", () => {
      document.getElementById("workbench").scrollIntoView({ behavior: "smooth" });
    });
    actions.appendChild(printBtn);
    actions.appendChild(againBtn);
    reportEl.appendChild(actions);
  }

  function ordinal(n) {
    n = Math.round(Number(n) || 0);
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
})();
