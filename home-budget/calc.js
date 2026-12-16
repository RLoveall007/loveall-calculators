/*
 * Home price vs. monthly budget: deterministic calculation core.
 * Works in the browser (window.HomeCalc) and in Node (require / import).
 *
 * Model: conventional fixed-rate mortgage only. No FHA, VA, USDA, financed
 * fees, points, or lender qualification.
 *
 * All monthly amounts are carried in whole cents so the displayed breakdown
 * adds up exactly and the verified total never exceeds the target.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HomeCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ROUND_STEP = 1000;
  var PMI_DOWN_FRACTION = 0.2; // PMI applies when down / price < 20%
  var FLOAT_SLACK = 1e-6;

  /* ---------- input parsing ---------- */

  /**
   * Classify what the visitor typed.
   * kinds: blank | partial (still being typed) | ok | negative | nonnumeric
   */
  function parseNumber(text) {
    var s = String(text == null ? '' : text).trim().replace(/[$,%\s]/g, '');
    if (s === '') return { kind: 'blank' };
    if (/^[+-]?\.?$/.test(s)) return { kind: 'partial' };
    if (/^\+?(\d+\.?\d*|\.\d+)$/.test(s)) {
      var v = parseFloat(s);
      return isFinite(v) ? { kind: 'ok', value: v } : { kind: 'nonnumeric' };
    }
    if (/^-(\d+\.?\d*|\.\d+)$/.test(s)) {
      var n = parseFloat(s);
      if (n === 0) return { kind: 'ok', value: 0 };
      return { kind: 'negative' };
    }
    return { kind: 'nonnumeric' };
  }

  /* ---------- mortgage math ---------- */

  /** Monthly principal-and-interest payment per $1 of loan. */
  function annuityFactor(annualRatePct, years) {
    var n = years * 12;
    var r = annualRatePct / 100 / 12;
    if (r === 0) return 1 / n;
    // r / (1 - (1 + r)^-n), written with log1p/expm1 so tiny rates stay accurate
    return r / -Math.expm1(-n * Math.log1p(r));
  }

  function toCents(dollars) {
    return Math.round(dollars * 100);
  }

  function pmiApplies(price, down) {
    return price > down * 5 + FLOAT_SLACK; // down / price < 0.20
  }

  /** Full monthly breakdown (in cents) at a specific home price. */
  function breakdownAt(price, s) {
    var loan = price - s.down;
    var a = annuityFactor(s.rate, s.years);
    var withPmi = pmiApplies(price, s.down);
    var pi = toCents(loan * a);
    var tax = toCents((price * s.taxPct) / 100 / 12);
    var ins = toCents(s.insuranceAnnual / 12);
    var pmi = withPmi ? toCents((loan * s.pmiPct) / 100 / 12) : 0;
    var hoa = toCents(s.hoaMonthly);
    return {
      loan: loan,
      pmiApplies: withPmi,
      cents: { pi: pi, tax: tax, insurance: ins, pmi: pmi, hoa: hoa, total: pi + tax + ins + pmi + hoa },
    };
  }

  /**
   * Highest price (unrounded) whose payment stays within `target`, or null.
   * The two PMI regions are solved separately because payment jumps up at
   * exactly 20% down:
   *   no PMI:  down < P <= 5 * down   (payment is linear in P)
   *   PMI:     P > 5 * down           (payment is linear in P)
   * Each candidate must lie inside its own region; the higher survivor wins.
   */
  function solveMaxPrice(s, target) {
    var a = annuityFactor(s.rate, s.years);
    var t = s.taxPct / 100 / 12;
    var pm = s.pmiPct / 100 / 12;
    var budget = target - s.insuranceAnnual / 12 - s.hoaMonthly;
    var down = s.down;
    var best = null;

    var noPmiRoot = (budget + down * a) / (a + t);
    var noPmiCap = Math.min(noPmiRoot, down * 5);
    if (noPmiCap > down) best = noPmiCap;

    var pmiRoot = (budget + down * (a + pm)) / (a + t + pm);
    if (pmiRoot > down * 5 && (best === null || pmiRoot > best)) best = pmiRoot;

    return best;
  }

  /**
   * Headline result for one monthly target.
   * Returns { status: 'ok', ... } or { status: 'unsupported', reason }.
   */
  function solve(s, target) {
    if (!(target > 0)) return { status: 'unsupported', reason: 'targetNonPositive' };

    var fixed = s.insuranceAnnual / 12 + s.hoaMonthly;
    if (target - fixed <= 0) return { status: 'unsupported', reason: 'fixedCosts' };

    var sup = solveMaxPrice(s, target);
    if (sup === null) return { status: 'unsupported', reason: 'noFinancedPurchase' };

    var targetCents = Math.floor(target * 100 + FLOAT_SLACK);
    var price = Math.floor((sup + FLOAT_SLACK) / ROUND_STEP) * ROUND_STEP;
    // The displayed payment is the sum of cent-rounded parts, so verify against that:
    // step down while it is over the target, then up while the next $1,000 still fits.
    function fits(p) { return p > s.down && breakdownAt(p, s).cents.total <= targetCents; }
    while (price > s.down && !fits(price)) price -= ROUND_STEP;
    if (price <= s.down) return { status: 'unsupported', reason: 'roundsToDown' };
    while (fits(price + ROUND_STEP)) price += ROUND_STEP;
    var bd = breakdownAt(price, s);

    var c = bd.cents;
    return {
      status: 'ok',
      target: target,
      price: price,
      down: s.down,
      loan: bd.loan,
      downPct: s.down / price,
      pmiApplies: bd.pmiApplies,
      breakdown: {
        pi: c.pi / 100,
        tax: c.tax / 100,
        insurance: c.insurance / 100,
        pmi: c.pmi / 100,
        hoa: c.hoa / 100,
        total: c.total / 100,
      },
      totalCents: c.total,
      targetCents: targetCents,
    };
  }

  /* ---------- contact helpers ---------- */

  function cleanPhone(raw) {
    var digits = String(raw || '').replace(/\D/g, '');
    if (digits.length < 7) return '';
    return (digits.length === 10 ? '+1' : '+') + digits;
  }

  function formatPhone(clean) {
    var m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(clean || '');
    return m ? '(' + m[1] + ') ' + m[2] + '-' + m[3] : clean || '';
  }

  function buildMessage(template, name) {
    return String(template).replace(/\[NAME\]/g, name || 'there');
  }

  /** sms: link. iOS wants "&body=", Android and others want "?body=". */
  function buildSmsHref(phone, body, isIOS) {
    var num = cleanPhone(phone);
    if (!num) return '';
    return 'sms:' + num + (isIOS ? '&' : '?') + 'body=' + encodeURIComponent(body);
  }

  return {
    ROUND_STEP: ROUND_STEP,
    parseNumber: parseNumber,
    annuityFactor: annuityFactor,
    pmiApplies: pmiApplies,
    breakdownAt: breakdownAt,
    solveMaxPrice: solveMaxPrice,
    solve: solve,
    cleanPhone: cleanPhone,
    formatPhone: formatPhone,
    buildMessage: buildMessage,
    buildSmsHref: buildSmsHref,
  };
});
