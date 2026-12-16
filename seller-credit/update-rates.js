/*
 * Pulls the Mortgage News Daily index and writes rates.json.
 * Run it once a day (see README.md). It never overwrites rates.json with a bad parse.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SOURCE_URL = 'https://www.mortgagenewsdaily.com/mortgage-rates';
const OUT = path.join(__dirname, 'rates.json');

const PRODUCTS = [
  ['30-year-fixed', '30yrFixed'],
  ['15-year-fixed', '15yrFixed'],
  ['30-year-jumbo', '30yrJumbo'],
  ['30-year-fha', '30yrFHA'],
  ['30-year-va', '30yrVA'],
  ['5-1-arm', 'arm'],
];

// The MND block comes first on the page; Freddie Mac and MBA follow with their own "as of".
function parseMnd(html) {
  const m = /as of (\d{1,2})\/(\d{1,2})\/(\d{2})/i.exec(html);
  if (!m) throw new Error('MND "as of" date not found. The page layout may have changed.');
  const next = html.slice(m.index + m[0].length).search(/as of \d{1,2}\/\d{1,2}\/\d{2}/i);
  const block = html.slice(m.index, next === -1 ? undefined : m.index + m[0].length + next);

  const rates = {};
  const row = /<td class="rate-product">\s*<a href="\/mortgage-rates\/([^"]+)">[^<]*<\/a>\s*<\/td>\s*<td class="rate">\s*([\d.]+)%/g;
  let r;
  while ((r = row.exec(block))) {
    const hit = PRODUCTS.find((p) => p[0] === r[1]);
    if (hit && !(hit[1] in rates)) rates[hit[1]] = parseFloat(r[2]);
  }

  const fixed = rates['30yrFixed'];
  if (!(fixed > 2 && fixed < 15)) throw new Error('30-year fixed rate missing or out of range: ' + fixed);

  const mm = String(m[1]).padStart(2, '0');
  const dd = String(m[2]).padStart(2, '0');
  return { asOf: `${2000 + Number(m[3])}-${mm}-${dd}`, asOfDisplay: m[0].slice(6), rates };
}

async function main() {
  const res = await fetch(SOURCE_URL, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LoanBeachRateBot/1.0; +https://www.loanbeach.com)' },
  });
  if (!res.ok) throw new Error('MND responded ' + res.status);
  const parsed = parseMnd(await res.text());
  const out = {
    source: 'Mortgage News Daily',
    sourceUrl: SOURCE_URL,
    asOf: parsed.asOf,
    asOfDisplay: parsed.asOfDisplay,
    fetchedAt: new Date().toISOString(),
    rates: parsed.rates,
  };
  fs.writeFileSync(OUT + '.tmp', JSON.stringify(out, null, 2) + '\n');
  fs.renameSync(OUT + '.tmp', OUT);
  console.log(`MND 30-yr fixed ${out.rates['30yrFixed']}% as of ${out.asOf}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Rate update failed, rates.json left unchanged: ' + err.message);
    process.exit(1);
  });
}

module.exports = { parseMnd };
