(function () {
  'use strict';

  var C = window.SellerCredit;
  var CFG = window.SC_CONFIG || {};
  var LISTING = window.SC_LISTING || {};
  var DOWN_CHOICES = [3, 5, 10, 15, 20, 25];
  var VS_CHOICES = [5000, 10000, 15000, 20000, 25000];
  var STALE_DAYS = 3;
  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || isIOS;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return (n < 0 ? '-$' : '$') + Math.round(Math.abs(n)).toLocaleString('en-US'); }
  function rateText(r) { return (Math.round(r * 1000) / 1000).toFixed(3).replace(/0$/, '') + '%'; }
  function pctText(p) { return (Math.round(p * 100) / 100).toString() + '%'; }
  function ptsText(p) { return String(+p.toFixed(3)); }
  function fmtInput(n) { return Math.round(n).toLocaleString('en-US'); }

  // ---- state: listing config, then link parameters, then what the visitor types ----
  var params = new URLSearchParams(location.search);
  function fromParams(name) {
    var v = params.get(name);
    return v == null || v === '' ? undefined : v;
  }
  var listing = {
    address: fromParams('address') || LISTING.address || '',
    agent: fromParams('agent') || LISTING.agent || '',
    brokerage: fromParams('brokerage') || LISTING.brokerage || '',
    price: C.parseNumber(fromParams('price') || LISTING.price),
  };
  var state = {
    price: isFinite(listing.price) && listing.price > 0 ? listing.price : 750000,
    down: (function () {
      var d = C.parseNumber(fromParams('down') || LISTING.down);
      return isFinite(d) && d >= 3 && d <= 50 ? d : 10;
    })(),
    temp: '2-1',
    amount: (function () {
      var v = C.parseNumber(fromParams('amount'));
      return isFinite(v) && v > 0 ? v : 10000;
    })(),
    mnd: null,
    rateTouched: false,
  };
  var rateFromLink = C.parseNumber(fromParams('rate') || LISTING.rate);
  var rateInitial = isFinite(rateFromLink) && rateFromLink > 0;

  // ---- input readers ----
  function readPrice() { var v = C.parseNumber($('price').value); return isFinite(v) && v >= 50000 ? v : NaN; }
  function readRate() { var v = C.parseNumber($('rate').value); return isFinite(v) && v >= 0.5 && v <= 20 ? v : NaN; }
  function readAssume() {
    function pick(id, def, lo, hi) {
      var v = C.parseNumber($(id).value);
      return isFinite(v) && v >= lo && v <= hi ? v : def;
    }
    return C.settings({
      closingPct: pick('a-closing', C.DEFAULTS.closingPct, 0, 10),
      taxPct: pick('a-tax', C.DEFAULTS.taxPct, 0, 5),
      insPct: pick('a-ins', C.DEFAULTS.insPct, 0, 3),
    });
  }

  // ---- shared pieces of markup ----
  function eqHtml(labelA, subA, g) {
    return '<div class="eq">' +
      '<div class="box"><span class="k">A. ' + labelA + '</span><span class="v">' + money(g.specific) + '</span><span class="s">' + subA + '</span></div>' +
      '<span class="op" aria-hidden="true">+</span>' +
      '<div class="box"><span class="k">B. Closing costs &amp; prepaids</span><span class="v">' + money(g.base) + '</span><span class="s">' + pctText(state.a.closingPct) + ' of the price</span></div>' +
      '<span class="op" aria-hidden="true">=</span>' +
      totalBox(g) + '</div>';
  }
  function totalBox(g) {
    return '<div class="box total"><span class="k">A + B = Total seller credit</span><span class="v">' + money(g.total) + '</span><span class="s">' + pctText(g.totalPct) + ' of the price</span></div>';
  }
  function flagHtml(g) {
    if (g.ok) {
      return '<p class="flag ok"><span aria-hidden="true">&#10003;</span><span>Within the ' + pctText(g.capPct) + ' maximum seller credit. <b>' + money(g.capDollars - g.total) + '</b> of room left.</span></p>';
    }
    return '<p class="flag bad"><span aria-hidden="true">&#10007;</span><span>Over the ' + pctText(g.capPct) + ' maximum by <b>' + money(g.over) + '</b>. After the basic closing costs, the most this credit can put toward the rate is <b>' + money(g.roomForSpecific) + '</b>.</span></p>';
  }
  function meterHtml(g) {
    var w = Math.min(100, g.capUsed * 100);
    return '<div class="meter' + (g.ok ? '' : ' bad') + '">' +
      '<div class="bar" role="img" aria-label="' + Math.round(g.capUsed * 100) + ' percent of the maximum seller credit used"><div class="fill" style="width:' + w.toFixed(1) + '%"></div></div>' +
      '<div class="cap-line"><span>' + money(g.total) + ' needed</span><span>Maximum ' + pctText(g.capPct) + ' = ' + money(g.capDollars) + '</span></div></div>';
  }

  // ---- render ----
  function render() {
    var price = readPrice();
    var rate = readRate();
    state.a = readAssume();
    var a = state.a;
    var ok = isFinite(price) && isFinite(rate);

    $('closing-pct-label').textContent = '(' + pctText(a.closingPct) + ')';
    renderDownChips();
    renderRateNote(rate);
    renderListingCard();
    renderAssumptions(a, rate);
    renderVsChips();

    var hide = ['three', 'temp-math', 'temp-path', 'perm', 'flat', 'vs-out'];
    if (!ok) {
      ['out-loan', 'out-base', 'out-cap'].forEach(function (id) { $(id).textContent = '-'; });
      $('cap-note').textContent = !isFinite(price)
        ? 'Enter a sales price of $50,000 or more to see the numbers.'
        : 'Enter an interest rate between 0.5% and 20% to see the numbers.';
      hide.forEach(function (id) { $(id).innerHTML = ''; });
      $('temp-seg').innerHTML = '';
      $('temp-explain').textContent = '';
      updateTextLinks(null);
      return;
    }
    state.price = price;

    var loan = C.loanAmount(price, state.down);
    var base = C.baseCosts(price, a);
    var cap = C.concessionCap(price, state.down, a);
    $('out-loan').textContent = money(loan);
    $('out-base').textContent = money(base);
    $('out-cap').textContent = money(cap.dollars);
    $('cap-pct-label').textContent = '(' + pctText(cap.pct) + ' of price)';
    $('cap-note').textContent = 'The limit is ' + pctText(a.capLowDownPct) + ' of the price when the down payment is under ' + a.capBreakDownPct + '%, and ' + pctText(a.capHighDownPct) + ' at ' + a.capBreakDownPct + '% or more. With ' + pctText(state.down) + ' down, the basic closing costs and prepaids use ' + money(base) + ' of it and leave ' + money(Math.max(0, cap.dollars - base)) + ' for a buydown.';

    var temps = C.TEMP_BUYDOWNS.map(function (s) { return C.tempBuydown(price, state.down, rate, s, a); });
    var perms = C.PERM_TIERS.map(function (t) { return C.permBuydown(price, state.down, rate, t, a); });
    var flat = C.flatCredit(price, state.down, a);
    var vs = C.priceDropVsCredit(price, state.down, rate, state.amount, a);

    renderOverview(temps, perms, flat);
    renderTemp(temps, loan);
    renderPerm(perms, loan);
    renderFlat(flat);
    renderVs(vs, price, rate);
    updateTextLinks({ price: price, rate: rate, temps: temps });
  }

  function renderDownChips() {
    $('down-btns').innerHTML = DOWN_CHOICES.map(function (d) {
      return '<button type="button" class="chip" data-down="' + d + '" aria-pressed="' + (state.down === d) + '">' + d + '%</button>';
    }).join('');
    // Leave the other box alone while the visitor is typing in it.
    var other = $('down-other');
    if (document.activeElement !== other) {
      other.value = DOWN_CHOICES.indexOf(state.down) === -1 ? String(state.down) : '';
    }
  }

  function renderRateNote(rate) {
    var el = $('rate-note');
    var m = state.mnd;
    if (!m) {
      el.textContent = rateInitial && !state.rateTouched ? 'Rate set from the link. You can change it.' : 'Enter the rate you want to use.';
      return;
    }
    var link = '<a href="' + esc(m.sourceUrl) + '" target="_blank" rel="noopener">Mortgage News Daily</a>';
    var text = '30-year fixed, ' + link + ', as of ' + esc(m.asOfDisplay) + ' (' + rateText(m.rates['30yrFixed']) + ').';
    var age = C.rateAgeDays(m.asOf, todayIso());
    if (age != null && age > STALE_DAYS) {
      text += ' <strong>This rate is ' + age + ' days old. Check the live rate before you quote it.</strong>';
    }
    if (isFinite(rate) && Math.abs(rate - m.rates['30yrFixed']) > 0.0005) {
      text += ' <button type="button" class="linkish" id="rate-reset">Use the Mortgage News Daily rate</button>';
    }
    el.innerHTML = text;
  }

  function renderListingCard() {
    var card = $('listing-card');
    if (!listing.address && !isFinite(listing.price) && !listing.agent) { card.hidden = true; return; }
    var meta = [];
    if (isFinite(listing.price) && listing.price > 0) meta.push('List price ' + money(listing.price));
    if (listing.agent) meta.push('Listing agent: ' + esc(listing.agent) + (listing.brokerage ? ', ' + esc(listing.brokerage) : ''));
    card.innerHTML = '<span class="tag">Prepared for this listing</span>' +
      (listing.address ? '<span class="addr">' + esc(listing.address) + '</span>' : '') +
      (meta.length ? '<span class="meta">' + meta.join(' &middot; ') + '</span>' : '');
    card.hidden = false;
  }

  function renderOverview(temps, perms, flat) {
    function span(list) {
      var lo = Math.min.apply(null, list.map(function (g) { return g.total; }));
      var hi = Math.max.apply(null, list.map(function (g) { return g.total; }));
      var fits = list.filter(function (g) { return g.ok; }).length;
      return { lo: lo, hi: hi, fits: fits, n: list.length };
    }
    var t = span(temps.map(function (x) { return x.guard; }));
    var p = span(perms.map(function (x) { return x.guard; }));
    function card(n, title, range, sub, href) {
      return '<li><span class="n">' + n + '</span><h3>' + title + '</h3><span class="range">' + range + '</span><span class="sub">' + sub + '</span><a href="' + href + '">See the math</a></li>';
    }
    $('three').innerHTML =
      card(1, 'Temporary buydown', money(t.lo) + ' to ' + money(t.hi), 'total credit, 1-0 up to 3-2-1. ' + t.fits + ' of ' + t.n + ' fit under the cap.', '#opt1') +
      card(2, 'Permanent rate buydown', money(p.lo) + ' to ' + money(p.hi), 'total credit, 0.375 point up to 2 points. ' + p.fits + ' of ' + p.n + ' fit under the cap.', '#opt2') +
      card(3, 'Flat closing cost credit', money(flat.total), 'closing costs &amp; prepaids only, ' + pctText(flat.totalPct) + ' of the price.', '#opt3');
  }

  function renderTemp(temps, loan) {
    var sel = temps.filter(function (t) { return t.id === state.temp; })[0] || temps[1];
    state.temp = sel.id;
    $('temp-seg').innerHTML = temps.map(function (t) {
      return '<button type="button" data-temp="' + t.id + '" aria-pressed="' + (t.id === state.temp) + '">' + t.label + '</button>';
    }).join('');

    var steps = C.TEMP_BUYDOWNS.filter(function (s) { return s.id === sel.id; })[0].steps;
    var parts = steps.map(function (cut, i) { return 'year ' + (i + 1) + ' is ' + cut + '% lower'; });
    $('temp-explain').textContent = sel.label + ': the rate in ' + parts.join(', ') + '. From year ' + (steps.length + 1) + ' the buyer pays the full note rate.';

    $('temp-math').innerHTML = eqHtml('Buydown cost', 'payment savings over ' + steps.length + (steps.length === 1 ? ' year' : ' years') + ' on ' + money(loan), sel.guard) +
      meterHtml(sel.guard) + flagHtml(sel.guard);

    var years = ['Year 1', 'Year 2', 'Year 3', 'Year 4 on'];
    var head = '<thead><tr><th scope="col">Choose a buydown</th>' + temps.map(function (t) {
      return '<th scope="col" class="' + (t.id === state.temp ? 'sel' : '') + '"><button type="button" data-temp="' + t.id + '" aria-pressed="' + (t.id === state.temp) + '">' + t.label + '</button></th>';
    }).join('') + '</tr></thead>';
    var rows = years.map(function (label, i) {
      return '<tr><th scope="row">' + label + '</th>' + temps.map(function (t) {
        var step = i < t.path.length - 1 ? t.path[i] : t.path[t.path.length - 1];
        var full = i >= t.path.length - 1;
        return '<td class="' + (t.id === state.temp ? 'sel' : '') + '"><span class="big">' + money(step.piti.total) + '/mo</span>' +
          '<span class="small">' + rateText(step.rate) + (full ? ' full rate' : ' bought down') + ' &middot; P&amp;I ' + money(step.pi) + '</span></td>';
      }).join('') + '</tr>';
    }).join('');
    function sum(label, fn) {
      return '<tr class="sum"><th scope="row">' + label + '</th>' + temps.map(function (t) {
        return '<td class="' + (t.id === state.temp ? 'sel' : '') + '">' + fn(t) + '</td>';
      }).join('') + '</tr>';
    }
    var foot = sum('A. Buydown cost', function (t) { return '<span class="big">' + money(t.guard.specific) + '</span>'; }) +
      sum('B. Closing costs &amp; prepaids', function (t) { return '<span class="big">' + money(t.guard.base) + '</span>'; }) +
      sum('A + B = Total credit', function (t) { return '<span class="big">' + money(t.guard.total) + '</span><span class="small">' + pctText(t.guard.totalPct) + ' of price</span>'; }) +
      sum('Under the ' + pctText(temps[0].guard.capPct) + ' cap?', function (t) {
        return t.guard.ok ? '<span class="pf ok">&#10003; Yes</span>' : '<span class="pf bad">&#10007; Over by ' + money(t.guard.over) + '</span>';
      });
    $('temp-path').innerHTML = '<caption class="sr">Estimated monthly payment by year for each temporary buydown</caption>' + head + '<tbody>' + rows + foot + '</tbody>';
  }

  function renderPerm(perms, loan) {
    $('perm').innerHTML = perms.map(function (p) {
      var g = p.guard;
      var be = p.breakevenMonths == null ? 'n/a' : Math.round(p.breakevenMonths) + ' months (' + (Math.round(p.breakevenMonths / 12 * 10) / 10) + ' years)';
      return '<article class="tier" aria-label="' + ptsText(p.points) + ' point permanent buydown">' +
        '<div class="head"><span class="pts">' + ptsText(p.points) + ' point' + (p.points === 1 ? '' : 's') + '</span><span class="cut">' + ptsText(p.cut) + '% lower</span></div>' +
        '<div class="rate">Rate ' + rateText(p.noteRate) + ' &rarr; <strong>' + rateText(p.rate) + '</strong></div>' +
        '<ul class="lines">' +
        '<li><span>A. Cost of points <small>(' + ptsText(p.points) + '% of ' + money(loan) + ')</small></span><span>' + money(g.specific) + '</span></li>' +
        '<li><span>B. Closing costs &amp; prepaids</span><span>' + money(g.base) + '</span></li>' +
        '<li class="total"><span>Total seller credit</span><span>' + money(g.total) + '</span></li>' +
        '<li><span>As a share of the price</span><span>' + pctText(g.totalPct) + '</span></li></ul>' +
        flagHtml(g) +
        '<div class="pay">Estimated payment (PITI)<br><b>' + money(p.pitiBefore.total) + ' &rarr; ' + money(p.pitiAfter.total) + '</b> per month<br>Buyer saves <b>' + money(p.savings) + '</b> a month<br>Breakeven: ' + be + '</div>' +
        '</article>';
    }).join('');
  }

  function renderFlat(g) {
    $('flat').innerHTML = '<div class="eq two">' +
      '<div class="box"><span class="k">Closing costs &amp; prepaids</span><span class="v">' + money(g.base) + '</span><span class="s">' + pctText(state.a.closingPct) + ' of ' + money(state.price) + '</span></div>' +
      '<span class="op" aria-hidden="true">=</span>' +
      '<div class="box total"><span class="k">Total seller credit</span><span class="v">' + money(g.total) + '</span><span class="s">' + pctText(g.totalPct) + ' of the price</span></div></div>' +
      meterHtml(g) + flagHtml(g) +
      '<p class="hint">Covers the buyer\'s typical lender, title, escrow and appraisal fees plus prepaid taxes, insurance and interest. This is a flat estimate, not a Loan Estimate. ' +
      'Room left under the cap for a buydown: <strong>' + money(g.roomForSpecific) + '</strong>.</p>';
  }

  function renderVs(vs, price, rate) {
    var d = vs.drop, c = vs.credit;
    var creditWins = c.monthly > d.monthly;
    var max = Math.max(d.monthly, c.monthly, 1);
    var pointsNote = c.rawPoints > state.a.maxPoints
      ? 'Buys the full ' + state.a.maxPoints + ' points. ' + money(c.unused) + ' of the credit is left over.'
      : ptsText(Math.round(c.points * 100) / 100) + ' points';
    var capFlag = c.withinCap ? '' :
      '<p class="flag bad"><span aria-hidden="true">&#10007;</span><span>' + money(vs.amount) + ' is over the ' + pctText(C.concessionCap(price, state.down, state.a).pct) + ' maximum seller credit (' + money(c.capDollars) + ') for this down payment.</span></p>';
    $('vs-out').innerHTML =
      '<div class="vs">' +
      '<div class="side"><h3>Drop the price ' + money(vs.amount) + '</h3>' +
      '<p class="small">New price ' + money(d.newPrice) + '. The loan is ' + money(vs.loan - d.newLoan) + ' smaller.</p>' +
      '<div class="big">' + money(d.monthly) + '/mo</div><p class="small">less for the buyer</p>' +
      '<ul class="lines"><li><span>Principal &amp; interest</span><span>' + money(d.piSavings) + '</span></li>' +
      '<li><span>Property tax (est.)</span><span>' + money(d.taxSavings) + '</span></li>' +
      '<li><span>Less cash down</span><span>' + money(d.lessDown) + '</span></li></ul></div>' +
      '<div class="side' + (creditWins ? ' win' : '') + '"><h3>Give a ' + money(vs.amount) + ' credit for the rate</h3>' +
      '<p class="small">' + pointsNote + '. Rate ' + rateText(rate) + ' to ' + rateText(c.rate) + ' (' + ptsText(Math.round(c.cut * 1000) / 1000) + '% lower).</p>' +
      '<div class="big">' + money(c.monthly) + '/mo</div><p class="small">less for the buyer, principal &amp; interest</p>' +
      '<ul class="lines"><li><span>Cost of points</span><span>' + money(c.spent) + '</span></li>' +
      '<li><span>Price stays at</span><span>' + money(price) + '</span></li></ul></div></div>' +
      capFlag +
      '<div class="bars" role="img" aria-label="Monthly savings: price drop ' + money(d.monthly) + ', credit ' + money(c.monthly) + '">' +
      '<div class="row"><span class="lab">Price drop</span><span class="track"><span class="fill" style="display:block;width:' + (d.monthly / max * 100).toFixed(1) + '%"></span></span><span class="val">' + money(d.monthly) + '</span></div>' +
      '<div class="row"><span class="lab">Rate buydown credit</span><span class="track"><span class="fill m" style="display:block;width:' + (c.monthly / max * 100).toFixed(1) + '%"></span></span><span class="val">' + money(c.monthly) + '</span></div></div>' +
      (vs.ratio && creditWins
        ? '<p class="punch">The same ' + money(vs.amount) + ' saves the buyer about <strong>' + (Math.round(vs.ratio * 10) / 10) + 'x more each month</strong> as a rate buydown. To match it with a price drop, the seller would have to cut the price by about <strong>' + money(vs.equivalentDrop) + '</strong>. Over 5 years that is ' + money(vs.fiveYearCredit) + ' vs ' + money(vs.fiveYearDrop) + '.</p>'
        : '') +
      '<ul class="talk"><li>A price drop also trims the seller\'s commission a little, so it costs the seller slightly less than the same dollars as a credit.</li>' +
      '<li>The credit leaves the recorded sale price, and the comp it sets for the neighborhood, where it was.</li>' +
      '<li>The credit has to fit under the cap and be allowed by the buyer\'s lender and loan program.</li></ul>';
  }

  function renderVsChips() {
    var host = $('vs-chips');
    host.innerHTML = VS_CHOICES.map(function (v) {
      return '<button type="button" class="chip" data-vs="' + v + '" aria-pressed="' + (state.amount === v) + '">' + money(v) + '</button>';
    }).join('');
  }

  function renderAssumptions(a, rate) {
    var m = state.mnd;
    var items = [
      'Interest rate: ' + (m ? 'Mortgage News Daily 30-year fixed index, as of ' + esc(m.asOfDisplay) + ' (' + rateText(m.rates['30yrFixed']) + ')' : 'the rate you entered') + '. You can type any rate your lender quotes.',
      'Closing costs &amp; prepaids: a flat ' + pctText(a.closingPct) + ' of the sales price. Always shown on its own line (B), never mixed into the cost of a buydown (A).',
      'Maximum seller credit: ' + pctText(a.capLowDownPct) + ' of the price when the buyer puts down under ' + a.capBreakDownPct + '%, and ' + pctText(a.capHighDownPct) + ' at ' + a.capBreakDownPct + '% or more down. Every option is checked against it. Some programs, such as FHA, VA and investment property, have different limits.',
      'Temporary buydown cost: the payment savings for each buydown year on the full loan amount. Buydown funds count toward the maximum seller credit.',
      'Permanent buydown pricing: 0.375 point lowers the rate 0.125%, 1 point lowers it 0.375%, and 2 points lower it 0.75%. We stop at 2 points. Points are a percent of the loan amount, not the price.',
      'Payments are 30-year fixed. Property tax is ' + pctText(a.taxPct) + ' and insurance is ' + pctText(a.insPct) + ' of the price each year. Mortgage insurance and HOA dues are not included.',
      'Price drop vs. credit: the credit is spent entirely on points at 0.375% per point, up to 2 points. The price drop also lowers the loan, the property tax and the cash needed down.',
    ];
    $('assumptions').innerHTML = items.map(function (t) { return '<li>' + t + '</li>'; }).join('');
  }

  // ---- text me ----
  var lastText = null;
  function textBody() {
    var parts = ['Hi ' + (CFG.name ? CFG.name.split(' ')[0] : 'Rick') + ', I used your seller credit calculator'];
    if (listing.address) parts[0] += ' for ' + listing.address;
    parts[0] += '.';
    if (lastText) {
      var sel = lastText.temps.filter(function (t) { return t.id === state.temp; })[0];
      parts.push('Price ' + money(lastText.price) + ', ' + pctText(state.down) + ' down, rate ' + rateText(lastText.rate) + '.');
      if (sel) parts.push('A ' + sel.label + ' buydown came to ' + money(sel.guard.total) + ' total credit.');
    }
    parts.push('Can you help me confirm the numbers?');
    return parts.join(' ');
  }
  function updateTextLinks(info) {
    lastText = info;
    var href = C.buildSmsHref(CFG.phone, textBody(), isIOS) || ('tel:' + String(CFG.phone || '').replace(/\D/g, ''));
    Array.prototype.forEach.call(document.querySelectorAll('[data-text-me]'), function (el) { el.setAttribute('href', href); });
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return Promise.reject(new Error('no clipboard'));
  }
  function onTextMe(e) {
    if (isPhone) return;
    e.preventDefault();
    var body = textBody();
    var note = $('contact-note');
    var phone = CFG.phone || '';
    function show(msg) { note.textContent = msg; note.hidden = false; note.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    copyText(body).then(
      function () { show('On a computer? Text ' + phone + ' from your phone. Your message is copied, so you can paste it in.'); },
      function () { show('On a computer? Text ' + phone + ' from your phone.'); }
    );
  }

  // ---- share link ----
  function siteRoot() { return new URL((CFG.root || '.') + '/', location.href).href; }
  function buildShareLink() {
    var q = new URLSearchParams();
    var addr = $('s-address').value.trim();
    var price = C.parseNumber($('s-price').value);
    var agent = $('s-agent').value.trim();
    if (addr) q.set('address', addr);
    if (isFinite(price) && price > 0) q.set('price', String(Math.round(price)));
    if (agent) q.set('agent', agent);
    q.set('down', String(state.down));
    var base = CFG.baseUrl ? CFG.baseUrl.replace(/\/?$/, '/') : siteRoot();
    $('s-link').value = base + '?' + q.toString();
    $('s-note').textContent = addr || price ? '' : 'Add an address and a price to make a page for a listing.';
  }

  function todayIso() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // ---- events ----
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('button, a') : null;
    if (!t) return;
    if (t.hasAttribute('data-down')) { state.down = Number(t.getAttribute('data-down')); render(); }
    else if (t.hasAttribute('data-temp')) { state.temp = t.getAttribute('data-temp'); render(); }
    else if (t.hasAttribute('data-vs')) { state.amount = Number(t.getAttribute('data-vs')); $('vs-amount').value = fmtInput(state.amount); render(); }
    else if (t.id === 'rate-reset' && state.mnd) { state.rateTouched = false; $('rate').value = String(state.mnd.rates['30yrFixed']); render(); }
    else if (t.hasAttribute('data-text-me')) onTextMe(e);
  });
  document.addEventListener('input', function (e) {
    var id = e.target.id;
    if (id === 'down-other') {
      var v = C.parseNumber(e.target.value);
      if (isFinite(v) && v >= 3 && v <= 50) { state.down = v; render(); }
    } else if (id === 'rate') { state.rateTouched = true; render(); }
    else if (id === 'price' || id.indexOf('a-') === 0) { render(); }
    else if (id === 'vs-amount') {
      var a = C.parseNumber(e.target.value);
      if (isFinite(a) && a > 0) { state.amount = a; render(); }
    } else if (id.indexOf('s-') === 0 && id !== 's-link') { buildShareLink(); }
  });
  document.addEventListener('focusout', function (e) {
    if (e.target.id === 'price' || e.target.id === 'vs-amount') {
      var v = C.parseNumber(e.target.value);
      if (isFinite(v) && v > 0) e.target.value = fmtInput(v);
    }
    if (e.target.id === 'down-other') render();
  });

  $('s-copy').addEventListener('click', function () {
    buildShareLink();
    var link = $('s-link').value;
    copyText(link).then(
      function () { $('s-note').textContent = 'Link copied. Paste it into a text or email to the listing agent.'; },
      function () { $('s-link').select(); $('s-note').textContent = 'Press Ctrl+C (or Cmd+C) to copy the link.'; }
    );
  });
  $('print-btn').addEventListener('click', function () { window.print(); });

  // ---- startup ----
  $('price').value = fmtInput(state.price);
  $('vs-amount').value = fmtInput(state.amount);
  if (rateInitial) $('rate').value = String(rateFromLink);
  if (listing.address) document.title = listing.address + ' | Seller Credit Calculator';
  buildShareLink();
  render();

  fetch((CFG.root || '.') + '/rates.json?v=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('rates ' + r.status); return r.json(); })
    .then(function (m) {
      if (!m || !m.rates || !(m.rates['30yrFixed'] > 0)) throw new Error('bad rates file');
      state.mnd = m;
      if (!state.rateTouched && !rateInitial) $('rate').value = String(m.rates['30yrFixed']);
      if (m.sourceUrl) $('mnd-link').setAttribute('href', m.sourceUrl);
      render();
    })
    .catch(function () {
      $('rate-note').textContent = 'Could not load today\'s Mortgage News Daily rate. Enter the rate you want to use.';
    });
})();
