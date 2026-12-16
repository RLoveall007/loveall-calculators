(function () {
  'use strict';

  var Calc = window.HomeCalc;
  var CFG = window.HOME_CALC_CONFIG || {};

  var DEMO = { target: 3000, down: 50000, rate: 6.5, term: '30', tax: 1.25, ins: 1800, hoa: 0, pmi: 0.5 };
  var DEMO_TEXT = { target: '3,000', down: '50,000', rate: '6.50', term: '30', tax: '1.25', ins: '1,800', hoa: '0', pmi: '0.50' };
  var LOWER_BY = 250;

  // positive: must be above zero. max: sanity ceiling so no field can produce Infinity.
  var FIELDS = {
    target: { money: true, positive: true, max: 1e6, label: 'monthly payment',
      blank: 'Enter a monthly payment.', zero: 'Enter a payment above $0.', maxMsg: 'Keep this at $1,000,000 or less.' },
    down: { money: true, positive: true, max: 1e8, label: 'down payment',
      blank: 'Enter a down payment.', zero: 'Down payment must be above $0. Zero-down financing is outside this version’s scope.', maxMsg: 'Keep this at $100,000,000 or less.' },
    rate: { max: 30, blank: 'Enter a rate. Use 0 for a 0% rate.', maxMsg: 'Keep this at 30% or less.' },
    tax: { max: 10, blank: 'Enter a percentage. Use 0 for none.', maxMsg: 'Keep this at 10% or less.' },
    ins: { money: true, max: 1e6, blank: 'Enter an amount. Use 0 for none.', maxMsg: 'Keep this at $1,000,000 or less.' },
    hoa: { money: true, max: 1e5, blank: 'Enter an amount. Use 0 for none.', maxMsg: 'Keep this at $100,000 or less.' },
    pmi: { max: 5, blank: 'Enter a percentage. Use 0 for none.', maxMsg: 'Keep this at 5% or less.' },
  };
  var KEYS = Object.keys(FIELDS);

  var money0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var money2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  function pctText(n) { return (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, '') + '%'; }

  var el = {};
  KEYS.forEach(function (k) { el[k] = document.getElementById(k); });
  el.term = document.getElementById('term');
  var errEl = {};
  KEYS.forEach(function (k) { errEl[k] = document.getElementById(k + '-err'); });

  var state = { touched: {}, focus: null, undo: null };

  /* ---------- validation ---------- */

  // Returns { state: 'ok' | 'pending' | 'error', value, msg }.
  // 'pending' means "not usable yet, but don't scold": the visitor is still typing,
  // or hasn't left the field. Results go neutral instead of showing stale numbers.
  function validate(key) {
    var f = FIELDS[key];
    var p = Calc.parseNumber(el[key].value);
    var settled = state.touched[key] && state.focus !== key;
    function late(msg) { return settled ? { state: 'error', msg: msg } : { state: 'pending' }; }

    if (p.kind === 'blank') return late(f.blank);
    if (p.kind === 'partial') return late('Enter a number.');
    if (p.kind === 'negative') return { state: 'error', msg: f.positive ? 'Enter a positive amount.' : 'Can’t be negative.' };
    if (p.kind === 'nonnumeric') return { state: 'error', msg: 'Numbers only, please.' };
    if (p.value > f.max) return { state: 'error', msg: f.maxMsg };
    if (f.positive && p.value <= 0) return late(f.zero);
    return { state: 'ok', value: p.value };
  }

  /* ---------- results ---------- */

  var cardEls = { a: document.getElementById('card-a'), b: document.getElementById('card-b') };

  function field(card, name) { return card.querySelector('[data-f="' + name + '"]'); }

  function setCard(card, result, extra) {
    if (result.status === 'wait') {
      card.dataset.state = 'wait';
      field(card, 'wait').textContent = result.text;
      return;
    }
    if (result.status === 'unsupported') {
      card.dataset.state = 'msg';
      field(card, 'msg').textContent = unsupportedText(result, extra);
      return;
    }
    var b = result.breakdown;
    card.dataset.state = 'ok';
    var t = result.target;
    field(card, 'sub').textContent = extra.label + ' ' + (t % 1 === 0 ? money0 : money2).format(t) + ' per month';
    field(card, 'price').textContent = money0.format(result.price);
    field(card, 'payment').textContent = money2.format(b.total);
    field(card, 'down').textContent = money0.format(result.down) + ' (' + (result.downPct * 100).toFixed(1) + '%)';
    field(card, 'loan').textContent = money0.format(result.loan);
    field(card, 'pi').textContent = money2.format(b.pi);
    field(card, 'tax').textContent = money2.format(b.tax);
    field(card, 'insurance').textContent = money2.format(b.insurance);
    field(card, 'pmi').textContent = money2.format(b.pmi);
    field(card, 'hoa').textContent = money2.format(b.hoa);
    field(card, 'total').textContent = money2.format(b.total);
    field(card, 'pminote').textContent = result.pmiApplies
      ? 'Down payment is under 20% of this price, so PMI is included.'
      : 'Down payment is 20% or more of this price, so no PMI is included.';
  }

  function unsupportedText(result, extra) {
    var target = extra && extra.target;
    var tm = target % 1 === 0 ? money0.format(target) : money2.format(target);
    switch (result.reason) {
      case 'targetNonPositive':
        return 'Setting aside $' + LOWER_BY + ' would leave no monthly target to work with. Increase your monthly target to compare.';
      case 'fixedCosts':
        return 'At ' + tm + ' per month, insurance and HOA alone use up the budget, so nothing is left for a mortgage payment. Try a higher monthly target or lower insurance and HOA amounts.';
      case 'roundsToDown':
        return 'Under these inputs, the price that fits rounds down to your down payment or less, so there is no financed purchase to show. Try a higher monthly target or a smaller down payment.';
      default:
        return 'A ' + tm + ' monthly payment does not support a financed purchase with a ' + money0.format(extra.down) + ' down payment under these inputs. Try a higher monthly target, a different down payment, or adjust the assumptions.';
    }
  }

  function renderSummary(v) {
    var list = document.getElementById('summary-list');
    function val(key, fmt) { return v[key].state === 'ok' ? fmt(v[key].value) : 'check entry'; }
    var items = [
      el.term.value + '-year fixed',
      val('rate', pctText) + ' interest rate',
      'Property tax ' + val('tax', pctText) + ' of price',
      'Insurance ' + val('ins', money0.format.bind(money0)) + ' per year',
      'HOA ' + val('hoa', money0.format.bind(money0)) + ' per month',
      'PMI ' + val('pmi', pctText) + ' of loan when down payment is under 20%',
    ];
    list.innerHTML = '';
    items.forEach(function (t) {
      var li = document.createElement('li');
      li.textContent = t;
      list.appendChild(li);
    });
  }

  function renderExampleFlag() {
    var same = KEYS.some(function (k) {
      var p = Calc.parseNumber(el[k].value);
      return p.kind === 'ok' && Math.abs(p.value - DEMO[k]) < 1e-9;
    }) || el.term.value === DEMO.term;
    document.getElementById('exampleFlag').hidden = !same;
  }

  var liveTimer = null;
  function announce(text) {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(function () { document.getElementById('live').textContent = text; }, 700);
  }

  function update() {
    var v = {};
    var allOk = true, anyError = false;
    KEYS.forEach(function (k) {
      v[k] = validate(k);
      var shown = v[k].state === 'error';
      errEl[k].textContent = shown ? v[k].msg : '';
      if (shown) el[k].setAttribute('aria-invalid', 'true'); else el[k].removeAttribute('aria-invalid');
      if (v[k].state !== 'ok') allOk = false;
      if (shown) anyError = true;
    });

    renderSummary(v);
    renderExampleFlag();
    updateNudgeButtons(v);

    if (!allOk) {
      var text = anyError ? 'Fix the highlighted field to see results.' : 'Finish your entry to see updated results.';
      setCard(cardEls.a, { status: 'wait', text: text });
      setCard(cardEls.b, { status: 'wait', text: text });
      return;
    }

    var s = {
      down: v.down.value, rate: v.rate.value, years: parseInt(el.term.value, 10),
      taxPct: v.tax.value, insuranceAnnual: v.ins.value, hoaMonthly: v.hoa.value, pmiPct: v.pmi.value,
    };
    var targetA = v.target.value;
    var targetB = targetA - LOWER_BY;
    var a = Calc.solve(s, targetA);
    var b = Calc.solve(s, targetB);
    setCard(cardEls.a, a, { label: 'Monthly target', target: targetA, down: s.down });
    setCard(cardEls.b, b, { label: 'Monthly target', target: targetB, down: s.down });

    announce(summaryLine('At your monthly target', a) + ' ' + summaryLine('With $' + LOWER_BY + ' more left each month', b));
  }

  function summaryLine(name, r) {
    return r.status === 'ok'
      ? name + ': estimated price at this payment ' + money0.format(r.price) + ', about ' + money2.format(r.breakdown.total) + ' per month.'
      : name + ': no financed purchase to show under these inputs.';
  }

  /* ---------- quick adjustments + undo ---------- */

  var btnDown = document.getElementById('btn-down');
  var btnTarget = document.getElementById('btn-target');
  var btnUndo = document.getElementById('btn-undo');
  var nudgeStatus = document.getElementById('nudge-status');

  var NUDGES = {
    down: { delta: 10000, name: 'Down payment' },
    target: { delta: 250, name: 'Monthly target' },
  };

  function updateNudgeButtons(v) {
    btnDown.disabled = !(v.down.state === 'ok' && v.down.value + NUDGES.down.delta <= FIELDS.down.max);
    btnTarget.disabled = !(v.target.state === 'ok' && v.target.value + NUDGES.target.delta <= FIELDS.target.max);
  }

  function formatField(key, n) {
    return FIELDS[key].money ? plain.format(n) : String(n);
  }

  function nudge(key) {
    var v = validate(key);
    if (v.state !== 'ok') return;
    var n = NUDGES[key];
    var next = Math.round((v.value + n.delta) * 100) / 100;
    var prev = el[key].value;
    el[key].value = formatField(key, next);
    state.touched[key] = true;
    state.undo = { key: key, prev: prev, applied: el[key].value };
    btnUndo.hidden = false;
    nudgeStatus.textContent = n.name + ' is now ' + money0.format(next) + '.';
    update();
  }

  function undo() {
    var u = state.undo;
    if (!u) return;
    el[u.key].value = u.prev;
    var p = Calc.parseNumber(u.prev);
    if (p.kind === 'ok') el[u.key].value = formatField(u.key, p.value);
    nudgeStatus.textContent = 'Undone. ' + NUDGES[u.key].name + ' is back to ' + money0.format(p.value) + '.';
    state.undo = null;
    btnUndo.hidden = true;
    update();
  }

  function clearUndoFor(key) {
    if (state.undo && state.undo.key === key) {
      state.undo = null;
      btnUndo.hidden = true;
      nudgeStatus.textContent = '';
    }
  }

  btnDown.addEventListener('click', function () { nudge('down'); });
  btnTarget.addEventListener('click', function () { nudge('target'); });
  btnUndo.addEventListener('click', undo);

  /* ---------- wiring ---------- */

  KEYS.forEach(function (k) {
    el[k].addEventListener('focus', function () { state.focus = k; update(); });
    el[k].addEventListener('input', function () { clearUndoFor(k); update(); });
    el[k].addEventListener('blur', function () {
      state.focus = null;
      state.touched[k] = true;
      var p = Calc.parseNumber(el[k].value);
      if (p.kind === 'ok') el[k].value = FIELDS[k].money ? plain.format(p.value) : String(p.value);
      update();
      if (validate(k).state === 'error' && el[k].closest('#adjust')) document.getElementById('adjust').open = true;
    });
  });
  el.term.addEventListener('change', update);

  // Mobile keyboards: pressing Enter just closes the keyboard; no page reload.
  document.getElementById('inputs').addEventListener('submit', function (e) { e.preventDefault(); });

  /* ---------- contact ---------- */

  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var note = document.getElementById('contact-note');
  var phone = Calc.cleanPhone(CFG.phone);

  function wireContact(anchor, template) {
    var body = Calc.buildMessage(template, CFG.contactName);
    if (phone) anchor.setAttribute('href', Calc.buildSmsHref(phone, body, isIOS));
    anchor.addEventListener('click', function (e) {
      if (!phone) {
        e.preventDefault();
        note.hidden = false;
        note.textContent = 'Texting isn’t set up on this page yet. Add the contact phone number in config.js.';
        return;
      }
      showFallback(body);
    });
  }

  // On a computer there may be no messaging app to open, so offer the number and the draft.
  function showFallback(body) {
    note.hidden = false;
    note.textContent = '';
    var line = document.createElement('div');
    line.textContent = 'Nothing opened? Text ' + Calc.formatPhone(phone) + ' and paste this message:';
    var draft = document.createElement('div');
    draft.style.cssText = 'margin-top:6px;font-style:italic';
    draft.textContent = body;
    var copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy message';
    copy.addEventListener('click', function () {
      var done = function () { copy.textContent = 'Copied'; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(body).then(done, function () {});
      else {
        var ta = document.createElement('textarea');
        ta.value = body; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (err) { /* leave label as is */ }
        document.body.removeChild(ta);
      }
    });
    note.appendChild(line); note.appendChild(draft); note.appendChild(copy);
  }

  wireContact(document.getElementById('text-home'), CFG.homeMessage || '');
  wireContact(document.getElementById('text-question'), CFG.questionMessage || '');

  /* ---------- init ---------- */

  KEYS.forEach(function (k) { el[k].value = DEMO_TEXT[k]; });
  el.term.value = DEMO.term;

  // Numbers carried over from the front page: #pay=3000&down=50000&rate=7.24
  // A hash, not a query string, so they are never sent to the server.
  var passed = new URLSearchParams(location.hash.slice(1));
  var carried = {};
  [['pay', 'target'], ['down', 'down'], ['rate', 'rate']].forEach(function (pair) {
    var p = Calc.parseNumber(passed.get(pair[0]) || '');
    var f = FIELDS[pair[1]];
    if (p.kind !== 'ok' || p.value > f.max || (f.positive && p.value <= 0)) return;
    el[pair[1]].value = f.money ? plain.format(p.value) : p.value.toFixed(2);
    carried[pair[1]] = p.value;
  });
  update();

  /* ---------- today's rate ---------- */

  var rateHelp = document.getElementById('rate-help');
  var rateEdited = 'rate' in carried;
  var today = null;

  // Fills today's rate for the chosen term, unless the visitor brought or typed their own.
  function applyTodayRate() {
    if (!today) return;
    var years = el.term.value === '15' ? '15' : '30'; // no 20-year average is published
    var rate = today.rates[years + 'yrFixed'];
    if (typeof rate !== 'number') return;
    if (!rateEdited) el.rate.value = rate.toFixed(2);
    var p = Calc.parseNumber(el.rate.value);
    var age = (Date.now() - new Date(today.asOf + 'T00:00:00').getTime()) / 864e5;
    rateHelp.textContent = p.kind === 'ok' && Math.abs(p.value - rate) < 0.005
      ? 'Mortgage News Daily ' + years + '-year fixed average as of ' + today.asOfDisplay +
        (age >= 4 ? '. This may be out of date.' : '. Not a rate quote.')
      : 'Your own rate. Not a rate quote.';
    update();
  }

  el.rate.addEventListener('input', function () { rateEdited = true; applyTodayRate(); });
  el.term.addEventListener('change', applyTodayRate);

  fetch('../seller-credit/rates.json?t=' + Date.now())
    .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
    .then(function (d) {
      today = d;
      // A carried rate that is just today's rate still follows the term selector.
      if (Math.abs(carried.rate - d.rates['30yrFixed']) < 0.005) rateEdited = false;
      applyTodayRate();
    })
    .catch(function () { /* keep the labeled example rate */ });
})();
