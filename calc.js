/* Tallyforge free calculators - pure math (tested in tests.js) + page wiring. No tracking, no cookies. */
(function (root) {
  "use strict";
  const num = (v) => { const x = parseFloat(String(v).replace(/[$,\s]/g, "")); return Number.isFinite(x) ? x : NaN; };
  const blank = (v) => String(v ?? "").trim() === "";

  // Max-loss line. Same rule as the Prop Firm Account Tracker:
  // peak = max(start, highest EOD balance, intraday high if intraday trailing)
  // static -> start - maxLoss; trailing -> peak - maxLoss, capped at start + lockOffset if a lock is set.
  function drawdown(p) {
    const { start, maxLoss, type, lockOffset, eodHigh, intradayHigh, balance } = p;
    let peak = Math.max(start, Number.isFinite(eodHigh) ? eodHigh : start);
    if (type === "intraday" && Number.isFinite(intradayHigh)) peak = Math.max(peak, intradayHigh);
    let line, locked = false, lockAt = null, peakToLock = null;
    if (type === "static") line = start - maxLoss;
    else {
      line = peak - maxLoss;
      if (Number.isFinite(lockOffset)) {
        lockAt = start + lockOffset; peakToLock = lockAt + maxLoss;
        if (line >= lockAt) { line = lockAt; locked = true; }
      }
    }
    const room = balance - line;
    const status = room <= 0 ? "BREACHED" : room <= 0.25 * maxLoss ? "LOW ROOM" : "OK";
    return { peak, line, room, status, locked, lockAt, peakToLock };
  }

  // Consistency rule: best day may be at most pct of total profit. Before the target is hit, compare to the target.
  function consistency(p) {
    const { target, pct, bestDay, profit } = p;
    const base = Math.max(profit, target);
    const share = profit > 0 ? bestDay / profit : null;
    const ok = bestDay <= pct * base + 1e-9;
    const needed = Math.max(target, bestDay / pct);          // total profit needed for the pass to be allowed
    const more = Math.max(0, needed - profit);
    const maxBestAtTarget = pct * target;                    // biggest day that still fits at exactly the target
    return { share, ok, needed, more, maxBestAtTarget };
  }

  // Futures position size: whole contracts whose loss at the stop (incl. round-trip fees) fits the risk budget.
  function positionSize(p) {
    const { risk, stopPts, pointValue, feeRT } = p;
    const perContract = stopPts * pointValue + feeRT;
    const contracts = perContract > 0 ? Math.max(0, Math.floor(risk / perContract + 1e-9)) : 0;
    return { perContract, contracts, riskUsed: contracts * perContract, left: risk - contracts * perContract };
  }

  // Evaluation cost / ROI.
  function costROI(p) {
    const { evalFee, attempts, resetFee, resets, activation, monthly, months, payouts } = p;
    const spent = evalFee * attempts + resetFee * resets + activation + monthly * months;
    const net = payouts - spent;
    return { spent, net, roi: spent > 0 ? net / spent : null, breakEven: Math.max(0, spent - payouts) };
  }

  const api = { num, blank, drawdown, consistency, positionSize, costROI };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TF = api;

  // ---------- page wiring ----------
  if (typeof document === "undefined") return;
  const $ = (id) => document.getElementById(id);
  const usd = (v) => (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pctf = (v) => (v * 100).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%";
  const out = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };
  const val = (id) => num($(id).value);
  const pill = (t) => `<span class="pill ${t === "OK" ? "ok" : t === "LOW ROOM" ? "warn" : "bad"}">${t}</span>`;
  const row = (k, v) => `<div class="r"><span>${k}</span><b>${v}</b></div>`;
  const need = (msg) => `<p class="hint">${msg}</p>`;

  const pages = {
    drawdown() {
      const type = $("dd-type").value;
      $("dd-intraday-wrap").hidden = type !== "intraday";
      $("dd-lock-wrap").hidden = type === "static";
      const p = { start: val("dd-start"), maxLoss: val("dd-maxloss"), type, lockOffset: blank($("dd-lock").value) ? NaN : val("dd-lock"),
                  eodHigh: blank($("dd-eodhigh").value) ? NaN : val("dd-eodhigh"), intradayHigh: blank($("dd-intrahigh").value) ? NaN : val("dd-intrahigh"),
                  balance: val("dd-balance") };
      if (![p.start, p.maxLoss, p.balance].every(Number.isFinite) || p.maxLoss <= 0) return out("dd-out", need("Enter the start balance, max loss and current balance."));
      const r = drawdown(p);
      let h = row("Peak balance used", usd(r.peak)) + row("Max-loss line", usd(r.line)) + row("Room to max loss", usd(r.room)) + `<div class="r"><span>Status</span>${pill(r.status)}</div>`;
      if (type !== "static" && r.lockAt !== null) h += `<p class="note">${r.locked ? `The line is locked at ${usd(r.lockAt)} and won't move up again.` : `The line locks at ${usd(r.lockAt)} once your peak balance reaches ${usd(r.peakToLock)}.`}</p>`;
      out("dd-out", h);
    },
    consistency() {
      const p = { target: val("cr-target"), pct: val("cr-pct") / 100, bestDay: val("cr-best"), profit: val("cr-profit") };
      if (![p.target, p.pct, p.bestDay, p.profit].every(Number.isFinite) || p.pct <= 0 || p.target <= 0) return out("cr-out", need("Enter the profit target, the rule %, your best day and your total profit."));
      const r = consistency(p);
      out("cr-out", row("Best day share of profit", r.share === null ? "-" : pctf(r.share)) + `<div class="r"><span>Consistency check</span>${pill(r.ok ? "OK" : "TOO HIGH")}</div>`
        + row("Total profit needed to pass", usd(r.needed)) + row("Still to make", usd(r.more))
        + `<p class="note">At exactly the ${usd(p.target)} target, your best day can be at most ${usd(r.maxBestAtTarget)}.</p>`);
    },
    position() {
      const sel = $("ps-inst").value; $("ps-pv").disabled = sel !== "custom"; if (sel !== "custom") $("ps-pv").value = sel;
      let risk = val("ps-risk");
      if ($("ps-mode").value === "pct") { const room = val("ps-room"); risk = room * val("ps-riskpct") / 100; }
      $("ps-room-wrap").hidden = $("ps-mode").value !== "pct"; $("ps-riskpct-wrap").hidden = $("ps-mode").value !== "pct"; $("ps-risk-wrap").hidden = $("ps-mode").value === "pct";
      const p = { risk, stopPts: val("ps-stop"), pointValue: val("ps-pv"), feeRT: blank($("ps-fee").value) ? 0 : val("ps-fee") };
      if (![p.risk, p.stopPts, p.pointValue, p.feeRT].every(Number.isFinite) || p.stopPts <= 0 || p.pointValue <= 0 || p.risk <= 0) return out("ps-out", need("Enter your risk, stop size and contract."));
      const r = positionSize(p);
      out("ps-out", row("Risk budget for this trade", usd(p.risk)) + row("Loss per contract at the stop (incl. fees)", usd(r.perContract))
        + row("Max contracts", String(r.contracts)) + row("Total loss if stopped out", usd(r.riskUsed))
        + (r.contracts === 0 ? `<p class="note">Even 1 contract would lose more than your risk budget. Use a smaller contract or a tighter stop.</p>` : ""));
    },
    cost() {
      const g = (id) => (blank($(id).value) ? 0 : val(id));
      const p = { evalFee: g("co-eval"), attempts: g("co-attempts"), resetFee: g("co-reset"), resets: g("co-resets"), activation: g("co-act"), monthly: g("co-monthly"), months: g("co-months"), payouts: g("co-payouts") };
      if (Object.values(p).some((x) => !Number.isFinite(x) || x < 0)) return out("co-out", need("Use positive numbers only."));
      const r = costROI(p);
      out("co-out", row("Total spent", usd(r.spent)) + row("Payouts received", usd(p.payouts)) + row("Net cash", usd(r.net))
        + row("Return on what you spent", r.roi === null ? "-" : pctf(r.roi)) + (r.breakEven > 0 ? row("Payouts still needed to break even", usd(r.breakEven)) : ""));
    },
  };
  document.addEventListener("DOMContentLoaded", () => {
    const page = document.body.dataset.calc; if (!pages[page]) return;
    document.querySelectorAll("input,select").forEach((el) => el.addEventListener("input", pages[page]));
    pages[page]();
  });
})(typeof window !== "undefined" ? window : globalThis);
