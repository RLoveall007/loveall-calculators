/*
 * Seller credit engine. Pure functions, no DOM, so the page and the tests share it.
 * Every number the page shows comes from here.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SellerCredit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULTS = {
    termYears: 30,
    closingPct: 1.9,        // closing costs + prepaids, % of sales price
    taxPct: 1.25,           // annual property tax, % of sales price (SoCal planning default)
    insPct: 0.35,           // annual homeowners insurance, % of sales price (estimate)
    capLowDownPct: 3,       // max seller concession when down payment is under capBreakDownPct
    capHighDownPct: 6,      // max seller concession at capBreakDownPct down or more
    capBreakDownPct: 10,
    maxPoints: 2,           // permanent buydown is modeled up to 2 points, then stops
    ratePerPoint: 0.375,    // % rate drop per point (2 points = 0.75% lower)
  };

  // Temporary buydowns: how many percentage points the rate is cut in each year.
  var TEMP_BUYDOWNS = [
    { id: '3-2-1', label: '3-2-1', steps: [3, 2, 1] },
    { id: '2-1', label: '2-1', steps: [2, 1] },
    { id: '1-0', label: '1-0', steps: [1] },
  ];

  // Permanent buydown tiers: cost in points of the loan amount, and the rate cut they buy.
  var PERM_TIERS = [
    { id: 'p0375', points: 0.375, cut: 0.125 },
    { id: 'p1', points: 1, cut: 0.375 },
    { id: 'p2', points: 2, cut: 0.75 },
  ];

  function settings(over) {
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) { out[k] = DEFAULTS[k]; });
    if (over) Object.keys(over).forEach(function (k) { if (typeof over[k] === 'number' && isFinite(over[k])) out[k] = over[k]; });
    return out;
  }

  function monthlyPI(loan, ratePct, years) {
    var n = (years || DEFAULTS.termYears) * 12;
    var r = Math.max(0, ratePct) / 100 / 12;
    if (!(loan > 0)) return 0;
    if (r === 0) return loan / n;
    return (loan * r) / (1 - Math.pow(1 + r, -n));
  }

  function loanAmount(price, downPct) {
    return Math.max(0, price) * (1 - downPct / 100);
  }

  function baseCosts(price, a) {
    return Math.max(0, price) * a.closingPct / 100;
  }

  // The most a seller can credit, as a share of the price, for a given down payment.
  function concessionCap(price, downPct, a) {
    var pct = downPct < a.capBreakDownPct ? a.capLowDownPct : a.capHighDownPct;
    return { pct: pct, dollars: Math.max(0, price) * pct / 100 };
  }

  // Taxes and insurance are estimates; mortgage insurance and HOA are not included.
  function pitiMonthly(price, pi, a) {
    var tax = price * a.taxPct / 100 / 12;
    var ins = price * a.insPct / 100 / 12;
    return { pi: pi, tax: tax, ins: ins, total: pi + tax + ins };
  }

  // Splits a credit into "the thing" + "basic closing costs and prepaids", and checks the cap.
  function guardrail(specific, price, downPct, a) {
    var base = baseCosts(price, a);
    var total = specific + base;
    var cap = concessionCap(price, downPct, a);
    var over = Math.max(0, total - cap.dollars);
    return {
      specific: specific,
      base: base,
      total: total,
      totalPct: price > 0 ? total / price * 100 : 0,
      capPct: cap.pct,
      capDollars: cap.dollars,
      ok: total <= cap.dollars + 0.005,
      over: over,
      roomForSpecific: Math.max(0, cap.dollars - base),
      capUsed: cap.dollars > 0 ? total / cap.dollars : 0,
    };
  }

  function tempBuydown(price, downPct, noteRate, structure, a) {
    var loan = loanAmount(price, downPct);
    var notePI = monthlyPI(loan, noteRate, a.termYears);
    var cost = 0;
    var path = structure.steps.map(function (cut, i) {
      var rate = Math.max(0, noteRate - cut);
      var pi = monthlyPI(loan, rate, a.termYears);
      var saving = notePI - pi;
      cost += saving * 12;
      return { label: 'Year ' + (i + 1), rate: rate, pi: pi, saving: saving, yearSaving: saving * 12, piti: pitiMonthly(price, pi, a) };
    });
    var final = {
      label: 'Year ' + (structure.steps.length + 1) + ' on',
      rate: noteRate, pi: notePI, saving: 0, yearSaving: 0, piti: pitiMonthly(price, notePI, a),
    };
    return {
      id: structure.id, label: structure.label, loan: loan, notePI: notePI,
      cost: cost, path: path.concat([final]), guard: guardrail(cost, price, downPct, a),
    };
  }

  function permBuydown(price, downPct, noteRate, tier, a) {
    var loan = loanAmount(price, downPct);
    var cost = loan * tier.points / 100;
    var notePI = monthlyPI(loan, noteRate, a.termYears);
    var newRate = Math.max(0, noteRate - tier.cut);
    var newPI = monthlyPI(loan, newRate, a.termYears);
    var savings = notePI - newPI;
    return {
      id: tier.id, points: tier.points, cut: tier.cut, loan: loan, cost: cost,
      rate: newRate, noteRate: noteRate, notePI: notePI, pi: newPI, savings: savings,
      pitiBefore: pitiMonthly(price, notePI, a), pitiAfter: pitiMonthly(price, newPI, a),
      breakevenMonths: savings > 0 ? cost / savings : null,
      guard: guardrail(cost, price, downPct, a),
    };
  }

  function flatCredit(price, downPct, a) {
    return guardrail(0, price, downPct, a);
  }

  // $X as a price drop versus $X as a seller credit spent on a permanent buydown.
  function priceDropVsCredit(price, downPct, noteRate, amount, a) {
    var d = downPct / 100;
    var loan = loanAmount(price, downPct);
    var notePI = monthlyPI(loan, noteRate, a.termYears);

    var newLoan = loanAmount(price - amount, downPct);
    var dropPI = notePI - monthlyPI(newLoan, noteRate, a.termYears);
    var dropTax = amount * a.taxPct / 100 / 12;
    var drop = {
      newPrice: price - amount, newLoan: newLoan, piSavings: dropPI, taxSavings: dropTax,
      monthly: dropPI + dropTax, lessDown: amount * d,
    };

    var rawPoints = loan > 0 ? amount / loan * 100 : 0;
    var points = Math.min(a.maxPoints, rawPoints);
    var cut = points * a.ratePerPoint;
    var newRate = Math.max(0, noteRate - cut);
    var creditPI = notePI - monthlyPI(loan, newRate, a.termYears);
    var spent = loan * points / 100;
    var cap = concessionCap(price, downPct, a);
    var credit = {
      points: points, rawPoints: rawPoints, cut: cut, rate: newRate, monthly: creditPI,
      spent: spent, unused: Math.max(0, amount - spent), withinCap: amount <= cap.dollars + 0.005,
      capDollars: cap.dollars,
    };

    var perDollar = monthlyPI(1, noteRate, a.termYears) * (1 - d) + a.taxPct / 100 / 12;
    return {
      amount: amount, loan: loan, notePI: notePI, drop: drop, credit: credit,
      ratio: drop.monthly > 0 ? credit.monthly / drop.monthly : null,
      equivalentDrop: perDollar > 0 ? credit.monthly / perDollar : null,
      fiveYearDrop: drop.monthly * 60, fiveYearCredit: credit.monthly * 60,
    };
  }

  function parseNumber(text) {
    if (typeof text === 'number') return isFinite(text) ? text : NaN;
    var cleaned = String(text == null ? '' : text).replace(/[^0-9.\-]/g, '');
    if (cleaned === '' || cleaned === '-' || cleaned === '.') return NaN;
    return parseFloat(cleaned);
  }

  function cleanPhone(phone) {
    var digits = String(phone || '').replace(/\D/g, '');
    if (digits.length === 10) return '+1' + digits;
    if (digits.length === 11 && digits.charAt(0) === '1') return '+' + digits;
    return '';
  }

  function buildSmsHref(phone, body, isIOS) {
    var num = cleanPhone(phone);
    if (!num) return '';
    return 'sms:' + num + (isIOS ? '&' : '?') + 'body=' + encodeURIComponent(body);
  }

  // Rates older than this many days get a warning in the page.
  function rateAgeDays(asOfIso, todayIso) {
    var a = Date.parse(asOfIso + 'T00:00:00Z');
    var b = Date.parse(todayIso + 'T00:00:00Z');
    if (!isFinite(a) || !isFinite(b)) return null;
    return Math.round((b - a) / 86400000);
  }

  return {
    DEFAULTS: DEFAULTS, TEMP_BUYDOWNS: TEMP_BUYDOWNS, PERM_TIERS: PERM_TIERS,
    settings: settings, monthlyPI: monthlyPI, loanAmount: loanAmount, baseCosts: baseCosts,
    concessionCap: concessionCap, pitiMonthly: pitiMonthly, guardrail: guardrail,
    tempBuydown: tempBuydown, permBuydown: permBuydown, flatCredit: flatCredit,
    priceDropVsCredit: priceDropVsCredit, parseNumber: parseNumber, cleanPhone: cleanPhone,
    buildSmsHref: buildSmsHref, rateAgeDays: rateAgeDays,
  };
});
