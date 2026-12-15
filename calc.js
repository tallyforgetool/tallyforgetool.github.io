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

  // ---------- Wedding (same rules as the Wedding Budget Tracker) ----------
  // Expected guests = planned count, or YES + PENDING x attendance %, rounded (tracker Setup C20).
  function expectedGuests(p) {
    const { mode, planned, yes, pending, attendance } = p;
    return mode === "rsvp" ? Math.round(yes + pending * attendance) : planned;
  }
  // Per-guest costs scale with the guest count; fixed costs don't. Tracker vendor total = ROUND((per guest x guests + flat) x (1 + tax/service), 2).
  function weddingCost(p) {
    const { guests, perGuest, taxPct, fixed, extra, budget } = p;
    const varPer = perGuest * (1 + taxPct);                       // one more guest, incl. tax + service
    const variable = Math.round(perGuest * guests * (1 + taxPct) * 100 + 1e-7) / 100;
    const total = variable + fixed;
    const plusN = Math.round(perGuest * (guests + extra) * (1 + taxPct) * 100 + 1e-7) / 100 - variable;
    const perHead = guests > 0 ? total / guests : null;
    let maxGuests = null;
    if (Number.isFinite(budget) && budget > 0) maxGuests = varPer > 0 ? Math.max(0, Math.floor((budget - fixed) / varPer + 1e-9)) : (fixed <= budget ? Infinity : 0);
    return { varPer, variable, total, plusN, perHead, maxGuests };
  }
  // Budget split: category budget = % x (total - contingency) (tracker Budget col C).
  function weddingBudget(p) {
    const { total, contPct, pcts, guests } = p;
    const cont = total * contPct, split = total - cont;
    const amounts = pcts.map((x) => x * split);
    const sumPct = pcts.reduce((a, b) => a + b, 0);
    return { cont, split, amounts, sumPct, pctOK: Math.abs(sumPct - 1) < 5e-5, perGuest: guests > 0 ? total / guests : null };
  }

  // ---------- Rental (same rules as the Rental Property Tracker) ----------
  // Monthly principal + interest. rate = yearly %, as a decimal.
  function mortgagePayment(loan, rate, years) {
    const n = Math.round(years * 12), r = rate / 12;
    if (loan <= 0 || n <= 0) return 0;
    return r === 0 ? loan / n : loan * r / (1 - Math.pow(1 + r, -n));
  }
  // First-12-months interest vs principal (Schedule E: interest = line 12, principal is not an expense).
  function yearOneSplit(loan, rate, years) {
    const pmt = mortgagePayment(loan, rate, years), r = rate / 12, n = Math.round(years * 12);
    let bal = loan, interest = 0, principal = 0;
    for (let m = 0; m < Math.min(12, n); m++) { const i = bal * r, pr = Math.min(bal, pmt - i); interest += i; principal += pr; bal -= pr; }
    return { pmt, interest, principal, balance: bal };
  }
  // NOI = rent collected - operating expenses (no interest, principal or improvements).
  // Cash flow = NOI - interest - principal - capital improvements (reserve). Cap rate = NOI / price. Cash-on-cash = cash flow / cash invested.
  function rentalCashFlow(p) {
    const { price, downPct, closing, rehab, rate, years, rent, otherIncome, vacancyPct, taxYr, insYr, hoa, utilities, maintPct, mgmtPct, capexPct, otherExp } = p;
    const loan = price * (1 - downPct), cash = price * downPct + closing + rehab;
    const gross = (rent + otherIncome) * 12, vacancy = gross * vacancyPct, income = gross - vacancy;
    const opex = taxYr + insYr + (hoa + utilities + otherExp) * 12 + income * (maintPct + mgmtPct);
    const noi = income - opex, y1 = yearOneSplit(loan, rate, years), debt = y1.interest + y1.principal;
    const capex = income * capexPct, cashFlow = noi - debt - capex;
    return { loan, cash, gross, vacancy, income, opex, noi, pmt: y1.pmt, interest: y1.interest, principal: y1.principal, debt, capex, cashFlow,
             capRate: price > 0 ? noi / price : null, coc: cash > 0 ? cashFlow / cash : null, dscr: debt > 0 ? noi / debt : null };
  }
  function capRate(p) {
    const { price, rentYr, opexYr, debtYr, improvYr, cash, targetCap } = p;
    const noi = rentYr - opexYr, cashFlow = noi - debtYr - improvYr;
    return { noi, cashFlow, cap: price > 0 ? noi / price : null, coc: cash > 0 ? cashFlow / cash : null,
             priceAtTarget: targetCap > 0 && noi > 0 ? noi / targetCap : null };
  }

  // ---------- More wedding / rental calculators ----------
  // Alcohol: drinks = guests x drinkers% x (first hour + extra hours x per hour) (+ optional toast). Bottles rounded up.
  function weddingAlcohol(p) {
    const { guests, drinkerPct, hours, firstHour, perHour, beerPct, winePct, liquorPct, toast } = p;
    const drinkers = guests * drinkerPct;
    const drinks = hours <= 0 ? 0 : drinkers * (firstHour + Math.max(0, hours - 1) * perHour);
    const up = (x) => Math.ceil(x - 1e-9);
    const beer = up(drinks * beerPct), wine = up(drinks * winePct / 5), liquor = up(drinks * liquorPct / 16), champagne = toast ? up(guests / 6) : 0;
    return { drinks, beer, beerCases: up(beer / 24), wine, wineCases: up(wine / 12), liquor, champagne, mixOK: Math.abs(beerPct + winePct + liquorPct - 1) < 5e-5 };
  }
  // Savings plan: what's left to save / months (and per week = per month x 12 / 52).
  function weddingSavings(p) {
    const { cost, saved, gifts, months } = p;
    const left = Math.max(0, cost - saved - gifts);
    const perMonth = months > 0 ? left / months : null;
    return { left, perMonth, perWeek: perMonth === null ? null : perMonth * 12 / 52, covered: cost > 0 ? Math.min(1, (saved + gifts) / cost) : null };
  }
  // Rent increase: by % or to a new amount.
  function rentIncrease(p) {
    const { rent, mode, pct, newRent } = p;
    const nr = mode === "pct" ? rent * (1 + pct) : newRent;
    return { newRent: nr, monthly: nr - rent, yearly: (nr - rent) * 12, pct: rent > 0 ? (nr - rent) / rent : null };
  }
  // DSCR = NOI / yearly debt service. Max loan at a target DSCR = PV of the payment NOI / target / 12.
  function dscr(p) {
    const { noi, loan, rate, years, target } = p;
    const debt = mortgagePayment(loan, rate, years) * 12;
    const ratio = debt > 0 ? noi / debt : null;
    let maxLoan = null;
    if (target > 0 && noi > 0 && years > 0) { const pm = noi / target / 12, n = Math.round(years * 12), r = rate / 12; maxLoan = r === 0 ? pm * n : pm * (1 - Math.pow(1 + r, -n)) / r; }
    return { debt, ratio, maxLoan };
  }

  const api = { num, blank, drawdown, consistency, positionSize, costROI, expectedGuests, weddingCost, weddingBudget, mortgagePayment, yearOneSplit, rentalCashFlow, capRate, weddingAlcohol, weddingSavings, rentIncrease, dscr };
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
    wcost() {
      const rsvp = $("wc-mode").value === "rsvp";
      $("wc-planned-wrap").hidden = rsvp; $("wc-rsvp-wrap").hidden = !rsvp;
      const g = (id) => (blank($(id).value) ? 0 : val(id));
      const guests = expectedGuests({ mode: rsvp ? "rsvp" : "planned", planned: g("wc-planned"), yes: g("wc-yes"), pending: g("wc-pending"), attendance: g("wc-att") / 100 });
      const perGuest = g("wc-cater") + g("wc-bar") + g("wc-rent") + g("wc-pgother");
      const p = { guests, perGuest, taxPct: g("wc-tax") / 100, fixed: g("wc-fixed"), extra: g("wc-extra"), budget: blank($("wc-budget").value) ? NaN : val("wc-budget") };
      if ([guests, perGuest, p.taxPct, p.fixed, p.extra].some((x) => !Number.isFinite(x) || x < 0) || guests <= 0) return out("wc-out", need("Enter your guest count and costs (positive numbers)."));
      const r = weddingCost(p);
      let h = (rsvp ? row("Expected guests (YES + pending x attendance)", String(guests)) : row("Guests", String(guests)))
        + row("Each extra guest costs (incl. tax + service)", usd(r.varPer)) + row("Per-guest costs, all guests", usd(r.variable)) + row("Fixed costs", usd(p.fixed))
        + row("Total wedding cost", usd(r.total)) + row("Cost per guest", usd(r.perHead))
        + row(`${p.extra} more guest${p.extra === 1 ? "" : "s"} would add`, usd(r.plusN)) + row(`${p.extra} fewer guest${p.extra === 1 ? "" : "s"} would save`, usd(r.variable - (Math.round(perGuest * Math.max(0, guests - p.extra) * (1 + p.taxPct) * 100 + 1e-7) / 100)));
      if (r.maxGuests !== null) h += r.maxGuests === Infinity ? `<p class="note">With no per-guest costs, the guest count doesn't change the total.</p>`
        : `<p class="note">${r.maxGuests > 0 ? `Your ${usd(p.budget)} budget covers up to <b>${r.maxGuests}</b> guests at these prices.` : `Your fixed costs alone are over the ${usd(p.budget)} budget.`}</p>`;
      out("wc-out", h);
    },
    wbudget() {
      const g = (id) => (blank($(id).value) ? 0 : val(id));
      const n = document.querySelectorAll("[data-cat]").length, pcts = [];
      for (let i = 0; i < n; i++) pcts.push(g("wb-p" + i) / 100);
      const p = { total: g("wb-total"), contPct: g("wb-cont") / 100, pcts, guests: g("wb-guests") };
      if ([p.total, p.contPct, p.guests, ...pcts].some((x) => !Number.isFinite(x) || x < 0) || p.contPct >= 1) return out("wb-out", need("Use positive numbers, and a contingency under 100%."));
      const r = weddingBudget(p);
      let h = row("Total budget", usd(p.total)) + row("Contingency (kept aside)", usd(r.cont)) + row("Budget to split", usd(r.split))
        + (r.perGuest !== null ? row("Budget per guest", usd(r.perGuest)) : "")
        + `<div class="r"><span>Category % total: ${pctf(r.sumPct)}</span>${pill(r.pctOK ? "OK" : "% NOT 100")}</div>`;
      document.querySelectorAll("[data-cat]").forEach((el, i) => { h += row(el.dataset.cat + ` <small class="hint">${pctf(pcts[i])}</small>`, usd(r.amounts[i])); });
      out("wb-out", h);
    },
    rental() {
      const g = (id) => (blank($(id).value) ? 0 : val(id)), pc = (id) => g(id) / 100;
      const p = { price: g("rc-price"), downPct: pc("rc-down"), closing: g("rc-closing"), rehab: g("rc-rehab"), rate: pc("rc-rate"), years: g("rc-years"),
                  rent: g("rc-rent"), otherIncome: g("rc-oinc"), vacancyPct: pc("rc-vac"), taxYr: g("rc-tax"), insYr: g("rc-ins"), hoa: g("rc-hoa"), utilities: g("rc-util"),
                  maintPct: pc("rc-maint"), mgmtPct: pc("rc-mgmt"), capexPct: pc("rc-capex"), otherExp: g("rc-oexp") };
      if (Object.values(p).some((x) => !Number.isFinite(x) || x < 0) || p.price <= 0 || p.rent <= 0 || p.downPct > 1 || p.vacancyPct > 1) return out("rc-out", need("Enter the price and rent, and use positive numbers (percents 0-100)."));
      if (p.downPct < 1 && p.years <= 0) return out("rc-out", need("Enter the loan term in years."));
      const r = rentalCashFlow(p), m = (v) => usd(v / 12);
      const r3 = (k, mo, yr, neg) => `<div class="r3"><span>${k}</span><b>${neg ? "-" : ""}${usd(mo)}</b><b>${neg ? "-" : ""}${usd(yr)}</b></div>`;
      out("rc-out", `<div class="r3 hint"><span></span><span>Month</span><span>Year</span></div>`
        + r3("Rent + other income", r.gross / 12, r.gross) + r3("Vacancy", r.vacancy / 12, r.vacancy, true)
        + r3("Operating expenses", r.opex / 12, r.opex, true) + r3("<b>Net operating income (NOI)</b>", r.noi / 12, r.noi)
        + r3("Mortgage (principal + interest)", r.pmt, r.debt, true) + r3("Capital improvement reserve", r.capex / 12, r.capex, true)
        + r3("<b>Cash flow</b>", r.cashFlow / 12, r.cashFlow)
        + row("Cap rate (NOI / price)", r.capRate === null ? "-" : pctf(r.capRate)) + row("Cash invested (down + closing + rehab)", usd(r.cash))
        + row("Cash-on-cash return", r.coc === null ? "-" : pctf(r.coc)) + row("Debt coverage (NOI / mortgage)", r.dscr === null ? "-" : r.dscr.toFixed(2) + "x")
        + `<p class="note">First 12 months of the loan: ${usd(r.interest)} interest (a deductible expense, Schedule E line 12) and ${usd(r.principal)} principal (not an expense).</p>`
        + (r.cashFlow < 0 ? `<p class="note">Negative cash flow: you'd add about ${m(-r.cashFlow)} a month from your own pocket.</p>` : ""));
    },
    alcohol() {
      const g = (id) => (blank($(id).value) ? 0 : val(id));
      const p = { guests: g("al-guests"), drinkerPct: g("al-drink") / 100, hours: g("al-hours"), firstHour: g("al-first"), perHour: g("al-per"),
                  beerPct: g("al-beer") / 100, winePct: g("al-wine") / 100, liquorPct: g("al-liq") / 100, toast: $("al-toast").value === "yes" };
      if (Object.values(p).some((x) => typeof x === "number" && (!Number.isFinite(x) || x < 0)) || p.guests <= 0) return out("al-out", need("Enter your guest count and hours (positive numbers)."));
      const r = weddingAlcohol(p), cost = { beer: g("al-pbeer"), wine: g("al-pwine"), liq: g("al-pliq"), ch: g("al-pch") };
      const total = r.beer * cost.beer + r.wine * cost.wine + r.liquor * cost.liq + r.champagne * cost.ch;
      out("al-out", row("Drinks to plan for", Math.ceil(r.drinks - 1e-9).toLocaleString("en-US"))
        + row("Beer (cans / bottles)", `${r.beer} <small class="hint">(${r.beerCases} cases of 24)</small>`)
        + row("Wine (750 ml bottles)", `${r.wine} <small class="hint">(${r.wineCases} cases of 12)</small>`)
        + row("Liquor (750 ml bottles)", String(r.liquor)) + (p.toast ? row("Champagne for the toast (bottles)", String(r.champagne)) : "")
        + (total > 0 ? row("Estimated cost", usd(total)) : "")
        + (r.mixOK ? "" : `<p class="note">Your beer + wine + liquor % add up to ${pctf(p.beerPct + p.winePct + p.liquorPct)}, not 100%.</p>`)
        + `<p class="note">Rounded up to whole bottles. Ask your venue about returns for unopened bottles.</p>`);
    },
    savings() {
      const g = (id) => (blank($(id).value) ? 0 : val(id));
      const p = { cost: g("sv-cost"), saved: g("sv-saved"), gifts: g("sv-gifts"), months: g("sv-months") };
      if (Object.values(p).some((x) => !Number.isFinite(x) || x < 0) || p.cost <= 0 || p.months <= 0) return out("sv-out", need("Enter the wedding cost and months to go (positive numbers)."));
      const r = weddingSavings(p);
      out("sv-out", row("Still to save", usd(r.left)) + row("Save each month", usd(r.perMonth)) + row("Or each week", usd(r.perWeek))
        + row("Covered so far (saved + family help)", pctf(r.covered)) + (r.left === 0 ? `<p class="note">You've already got it covered.</p>` : ""));
    },
    rentinc() {
      const pctMode = $("ri-mode").value === "pct"; $("ri-pct-wrap").hidden = !pctMode; $("ri-new-wrap").hidden = pctMode;
      const p = { rent: val("ri-rent"), mode: pctMode ? "pct" : "new", pct: val("ri-pct") / 100, newRent: val("ri-new") };
      if (!Number.isFinite(p.rent) || p.rent <= 0 || (pctMode ? !Number.isFinite(p.pct) : !Number.isFinite(p.newRent) || p.newRent < 0)) return out("ri-out", need("Enter the current rent and the increase."));
      const r = rentIncrease(p);
      out("ri-out", row("New monthly rent", usd(r.newRent)) + row("Change per month", usd(r.monthly)) + row("Change per year", usd(r.yearly)) + row("Increase", pctf(r.pct)));
    },
    dscr() {
      const g = (id) => (blank($(id).value) ? 0 : val(id));
      const noiMode = $("ds-mode").value === "noi"; $("ds-noi-wrap").hidden = !noiMode; $("ds-calc-wrap").hidden = noiMode;
      const noi = noiMode ? g("ds-noi") : g("ds-rent") * 12 - g("ds-opex");
      const p = { noi, loan: g("ds-loan"), rate: g("ds-rate") / 100, years: g("ds-years"), target: g("ds-target") };
      if ([p.loan, p.rate, p.years, p.target].some((x) => !Number.isFinite(x) || x < 0) || !Number.isFinite(noi) || p.loan <= 0 || p.years <= 0) return out("ds-out", need("Enter the NOI (or rent and expenses) and the loan."));
      const r = dscr(p);
      const tag = r.ratio === null ? "-" : r.ratio >= 1.25 ? "OK" : r.ratio >= 1 ? "LOW ROOM" : "BELOW 1";
      out("ds-out", row("Net operating income (year)", usd(noi)) + row("Mortgage payments (year)", usd(r.debt))
        + `<div class="r"><span>DSCR</span><b>${r.ratio === null ? "-" : r.ratio.toFixed(2) + "x"} ${tag === "-" ? "" : `<span class="pill ${tag === "OK" ? "ok" : tag === "LOW ROOM" ? "warn" : "bad"}">${tag === "LOW ROOM" ? "TIGHT" : tag}</span>`}</b></div>`
        + (r.maxLoan !== null ? row(`Largest loan at ${p.target.toFixed(2)}x`, usd(r.maxLoan)) : "")
        + (r.ratio !== null && r.ratio < 1 ? `<p class="note">Below 1.00x the rent doesn't cover the mortgage.</p>` : ""));
    },
    cap() {
      const g = (id) => (blank($(id).value) ? 0 : val(id));
      const p = { price: g("cp-price"), rentYr: g("cp-rent"), opexYr: g("cp-opex"), debtYr: g("cp-debt"), improvYr: g("cp-improv"), cash: g("cp-cash"), targetCap: g("cp-target") / 100 };
      if (Object.values(p).some((x) => !Number.isFinite(x) || x < 0) || p.price <= 0) return out("cp-out", need("Enter the price and yearly numbers (positive numbers)."));
      const r = capRate(p);
      out("cp-out", row("Net operating income (NOI)", usd(r.noi)) + row("Cap rate", r.cap === null ? "-" : pctf(r.cap))
        + row("Cash flow (after mortgage + improvements)", usd(r.cashFlow)) + row("Cash-on-cash return", r.coc === null ? "-" : pctf(r.coc))
        + (r.priceAtTarget !== null ? row(`Price at your target cap rate (${pctf(p.targetCap)})`, usd(r.priceAtTarget)) : ""));
    },
  };
  document.addEventListener("DOMContentLoaded", () => {
    const page = document.body.dataset.calc; if (!pages[page]) return;
    document.querySelectorAll("input,select").forEach((el) => el.addEventListener("input", pages[page]));
    pages[page]();
  });
})(typeof window !== "undefined" ? window : globalThis);
