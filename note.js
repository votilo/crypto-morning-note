/* Morning crypto note: data, maths and markup. Plain script; also loads in Node for tests. */
(function (root) {
  'use strict';
  const OKX = 'https://www.okx.com';
  const DRB = 'https://www.deribit.com';
  const ASSETS = ['BTC', 'ETH'];
  // Fed funds range, from the Dec 9, 2026 FOMC statement. Update after each FOMC.
  const FED = { lo: 4.0, hi: 4.25, asOf: '2026-12-09',
    src: 'https://federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm' };
  // US macro calendar, each date checked against two sources on 2026-12-25. Times in UTC.
  const MACRO = [
    { t: '2026-12-25T08:00:00Z', ev: 'Deribit and OKX December quarterly futures expire', note: 'US markets closed for Christmas',
      src: [['Deribit expiry policy', 'https://support.deribit.com/hc/articles/25944688876957'], ['Deribit API docs', 'https://docs.deribit.com/api-reference/market-data/public-get_book_summary_by_currency']] },
    { t: '2026-12-30T19:00:00Z', ev: 'FOMC minutes, Dec 8-9 meeting', note: 'How many more hikes members see',
      src: [['Fed December calendar', 'https://www.federalreserve.gov/newsevents/2026-december.htm'], ['Regards of Wall Street', 'https://www.regardsofwallstreet.com/news/fomc-minutes-december-30-2026-what-time-january-hike']] },
    { t: '2027-01-05T15:00:00Z', ev: 'US JOLTS job openings (Nov)', note: 'Previous 7.74M (Oct)',
      src: [['BLS January schedule', 'https://www.bls.gov/schedule/2027/01_sched_list.htm'], ['BLS JOLTS release', 'https://www.bls.gov/news.release/jolts.htm']] },
    { t: '2027-01-08T13:30:00Z', ev: 'US payrolls (Dec)', note: 'A week later than usual because of New Year',
      src: [['BLS January schedule', 'https://www.bls.gov/schedule/2027/01_sched_list.htm'], ['StockTitan', 'https://www.stocktitan.net/articles/jobs-report-dates-2027']] },
    { t: '2027-01-13T13:30:00Z', ev: 'US CPI (Dec)', note: '',
      src: [['BLS January schedule', 'https://www.bls.gov/schedule/2027/01_sched_list.htm'], ['Forex Fundamentals', 'https://forexfundamentals.com/economic-calendar/us-cpi/2027-01-13']] },
    { t: '2027-01-27T19:00:00Z', ev: 'FOMC rate decision', note: 'First meeting of 2027',
      src: [['Fed 2027 schedule', 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm'], ['Fed meeting calendar', 'https://federalreserve.gov/monetarypolicy/fomccalendars.htm']] },
  ];
  const MACRO_CHECKED = '2026-12-25';

  const num = x => (x === '' || x == null) ? NaN : +x;
  const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
  function drbExpiry(name) { // BTC-26MAR27 -> Date 08:00 UTC
    const m = /-(\d{1,2})([A-Z]{3})(\d{2})$/.exec(name); if (!m) return null;
    return new Date(Date.UTC(2000 + +m[3], MON[m[2]], +m[1], 8));
  }
  function okxExpiry(id) { // BTC-USD-270326
    const m = /-(\d{2})(\d{2})(\d{2})$/.exec(id); if (!m) return null;
    return new Date(Date.UTC(2000 + +m[1], +m[2] - 1, +m[3], 8));
  }
  const isQuarter = d => [2, 5, 8, 11].includes(d.getUTCMonth());

  // ---- fetch layer ----
  async function getJSON(url, ms) {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), ms || 8000);
    try { const r = await fetch(url, { signal: c.signal, cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  async function fetchRaw(get) {
    get = get || getJSON;
    const jobs = {};
    for (const a of ASSETS) {
      jobs['tk_' + a] = OKX + '/api/v5/market/ticker?instId=' + a + '-USDT';
      jobs['cd_' + a] = OKX + '/api/v5/market/candles?instId=' + a + '-USDT&bar=1Dutc&limit=31';
      jobs['fr_' + a] = OKX + '/api/v5/public/funding-rate?instId=' + a + '-USDT-SWAP';
      jobs['fu_' + a] = OKX + '/api/v5/market/tickers?instType=FUTURES&instFamily=' + a + '-USD';
      jobs['ix_' + a] = OKX + '/api/v5/market/index-tickers?instId=' + a + '-USD';
      jobs['db_' + a] = DRB + '/api/v2/public/get_book_summary_by_currency?currency=' + a + '&kind=future';
    }
    const keys = Object.keys(jobs);
    const res = await Promise.allSettled(keys.map(k => get(jobs[k])));
    const raw = {}, errors = {};
    res.forEach((r, i) => { const k = keys[i];
      if (r.status === 'fulfilled' && r.value && (r.value.code === '0' || r.value.result)) raw[k] = r.value;
      else errors[k] = r.status === 'rejected' ? String(r.reason && r.reason.message || r.reason) : 'bad response'; });
    return { raw, errors, at: Date.now() };
  }

  // ---- maths ----
  function compute(pack, now) {
    const { raw } = pack; now = now || pack.at || Date.now();
    const out = { asOf: new Date(now).toISOString(), assets: {}, funding: [], basis: [], expiring: [], venues: {} };
    const okxOk = ASSETS.some(a => raw['tk_' + a]), drbOk = ASSETS.some(a => raw['db_' + a]);
    out.venues = { OKX: okxOk, Deribit: drbOk };
    for (const a of ASSETS) {
      const tk = raw['tk_' + a] && raw['tk_' + a].data[0];
      const cd = raw['cd_' + a] && raw['cd_' + a].data;
      const ix = raw['ix_' + a] && raw['ix_' + a].data[0];
      const dbl = raw['db_' + a] && raw['db_' + a].result;
      const dIdx = dbl && dbl.length ? num(dbl[0].estimated_delivery_price) : NaN;
      const o = { ok: !!tk };
      if (tk) Object.assign(o, { spot: num(tk.last), bid: num(tk.bidPx), ask: num(tk.askPx), open24h: num(tk.open24h),
        high24h: num(tk.high24h), low24h: num(tk.low24h), volUsd: num(tk.volCcy24h), ts: num(tk.ts) });
      if (tk) o.chg24h = (o.spot / o.open24h - 1) * 100;
      o.index = ix ? num(ix.idxPx) : dIdx;
      if (cd && cd.length > 8) {
        const done = cd.slice(1).map(r => ({ t: num(r[0]), o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]) }));
        const y = done[0], wk = done.slice(0, 7), m = done.slice(0, 30);
        const hiD = m.reduce((p, q) => q.h > p.h ? q : p), loD = m.reduce((p, q) => q.l < p.l ? q : p);
        Object.assign(o, { yday: y, wk: { h: Math.max(...wk.map(d => d.h)), l: Math.min(...wk.map(d => d.l)) },
          m30: { h: hiD.h, l: loD.l, hiT: hiD.t, loT: loD.t }, closes: m.map(d => d.c).reverse() });
      }
      out.assets[a] = o;

      const fr = raw['fr_' + a] && raw['fr_' + a].data[0];
      if (fr) out.funding.push({ venue: 'OKX', asset: a, inst: fr.instId, rate8h: num(fr.fundingRate), ann: num(fr.fundingRate) * 3 * 365 * 100,
        premium: num(fr.premium) * 100, next: num(fr.fundingTime) });
      if (dbl) {
        const p = dbl.find(x => /PERPETUAL$/.test(x.instrument_name));
        if (p) out.funding.push({ venue: 'Deribit', asset: a, inst: p.instrument_name, rate8h: num(p.funding_8h), ann: num(p.funding_8h) * 3 * 365 * 100,
          premium: (num(p.mark_price) / dIdx - 1) * 100, next: null });
        const fut = dbl.map(x => ({ x, e: drbExpiry(x.instrument_name) })).filter(z => z.e);
        fut.filter(z => z.e - now > 0 && z.e - now <= 864e5 && num(z.x.open_interest) > 1e6)
          .forEach(z => out.expiring.push({ venue: 'Deribit', asset: a, contract: z.x.instrument_name, expiry: z.e.getTime(), oiUsd: num(z.x.open_interest) }));
        fut.filter(z => isQuarter(z.e) && (z.e - now) / 864e5 > 14).sort((p, q) => p.e - q.e).slice(0, 2).forEach(z => {
          const px = num(z.x.mark_price), days = (z.e - now) / 864e5, prem = (px / dIdx - 1) * 100;
          out.basis.push({ venue: 'Deribit', asset: a, contract: z.x.instrument_name, expiry: z.e.getTime(), days, price: px, index: dIdx, prem, ann: prem * 365 / days });
        });
      }
      const fu = raw['fu_' + a] && raw['fu_' + a].data;
      if (fu && ix) {
        const idx = num(ix.idxPx);
        fu.map(x => ({ x, e: okxExpiry(x.instId) })).filter(z => z.e && isQuarter(z.e) && (z.e - now) / 864e5 > 14)
          .sort((p, q) => p.e - q.e).slice(0, 2).forEach(z => {
            const b = num(z.x.bidPx), k = num(z.x.askPx), px = b > 0 && k > 0 ? (b + k) / 2 : num(z.x.last);
            const days = (z.e - now) / 864e5, prem = (px / idx - 1) * 100;
            out.basis.push({ venue: 'OKX', asset: a, contract: z.x.instId, expiry: z.e.getTime(), days, price: px, index: idx, prem, ann: prem * 365 / days });
          });
      }
    }
    out.macro = MACRO.filter(m => Date.parse(m.t) > now - 6 * 36e5).slice(0, 6);
    out.desk = desk(out, now);
    return out;
  }

  // ---- formatting ----
  const nf = (x, d) => isFinite(x) ? x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : 'n/a';
  const px = (a, x) => nf(x, a === 'BTC' ? 0 : 2);
  const pct = (x, d) => isFinite(x) ? (x > 0 ? '+' : '') + nf(x, d == null ? 2 : d) + '%' : 'n/a';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function hkt(t, opt) { return new Date(t).toLocaleString('en-GB', Object.assign({ timeZone: 'Asia/Hong_Kong' }, opt)); }
  const hm = t => hkt(t, { hour: '2-digit', minute: '2-digit', hour12: false });
  const dayLabel = t => hkt(t, { weekday: 'short', day: 'numeric', month: 'short' });
  const range = arr => { const v = arr.filter(isFinite); if (!v.length) return 'n/a';
    const lo = Math.min(...v), hi = Math.max(...v); return lo === hi ? nf(lo, 1) + '%' : nf(lo, 1) + '% to ' + nf(hi, 1) + '%'; };
  function tenor(t) { return new Date(t).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }) + " '" + String(new Date(t).getUTCFullYear()).slice(2); }

  function desk(d, now) {
    const B = d.assets.BTC, E = d.assets.ETH, L = [];
    if (B && B.ok) {
      const step = 5000, up = Math.ceil(B.spot / step) * step, dn = Math.floor(B.spot / step) * step;
      const near = (up - B.spot) < (B.spot - dn) ? up : dn;
      let s = 'BTC is ' + (B.chg24h >= 0 ? 'up ' : 'down ') + nf(Math.abs(B.chg24h), 1) + '% over 24 hours at ' + px('BTC', B.spot) + ' on OKX';
      if (B.yday) s += ', after trading between ' + px('BTC', B.yday.l) + ' and ' + px('BTC', B.yday.h) + ' yesterday (UTC)';
      s += '. The nearest round level is ' + px('BTC', near) + ', ' + nf(Math.abs(near / B.spot - 1) * 100, 1) + '% ' + (near > B.spot ? 'above' : 'below') + '.';
      if (B.m30) s += ' The 30-day range runs from ' + px('BTC', B.m30.l) + ' to ' + px('BTC', B.m30.h) + '.';
      L.push(s);
    }
    if (E && E.ok && B && B.ok) {
      const rel = E.chg24h - B.chg24h;
      L.push('ETH is ' + (E.chg24h >= 0 ? 'up ' : 'down ') + nf(Math.abs(E.chg24h), 1) + '% at ' + px('ETH', E.spot) + ', so ETH/BTC is ' +
        (Math.abs(rel) < 0.3 ? 'roughly unchanged' : (rel < 0 ? 'lower, with BTC leading' : 'higher, with ETH leading')) + ' on the day.');
    }
    const fb = d.funding.filter(f => f.asset === 'BTC' && isFinite(f.ann));
    if (fb.length) {
      const avg = fb.reduce((s, f) => s + f.ann, 0) / fb.length;
      const word = avg < 0 ? 'negative, so shorts are paying longs' : avg < 5 ? 'close to flat' : avg < 15 ? 'moderately positive' : 'elevated, a sign of crowded longs';
      const okx = fb.find(f => f.venue === 'OKX');
      L.push('BTC perpetual funding is ' + word + ': ' + fb.map(f => nf(f.ann, 1) + '% a year on ' + f.venue).join(' and ') + '.' +
        (okx && isFinite(okx.premium) ? ' OKX perps trade ' + (okx.premium < 0 ? 'slightly below' : 'slightly above') + ' the index (' + pct(okx.premium, 3) + ').' : ''));
    }
    const bb = d.basis.filter(b => b.asset === 'BTC');
    if (bb.length) {
      const first = Math.min(...bb.map(b => b.expiry)), near = bb.filter(b => b.expiry === first).map(b => b.ann), far = bb.filter(b => b.expiry !== first).map(b => b.ann);
      const all = bb.map(b => b.ann), mx = Math.max(...all);
      L.push('The BTC futures curve is ' + (Math.min(...all) > 0 ? 'in contango' : 'flat to inverted') + ', about ' + range(near) + ' annualized to ' + tenor(first) +
        (far.length ? ' and ' + range(far) + ' further out' : '') + '. ' + (mx < FED.lo ? 'That is below the Fed funds range of ' + nf(FED.lo, 2) + '% to ' + nf(FED.hi, 2) + '%, so cash-and-carry pays less than cash.' :
          'The top of the curve is at or above the Fed funds range of ' + nf(FED.lo, 2) + '% to ' + nf(FED.hi, 2) + '%.'));
    }
    if (d.expiring.length) {
      const t = d.expiring[0].expiry;
      L.push('Deribit contracts expiring at ' + hm(t) + ' HKT carry about ' + d.expiring.map(x => 'US$' + nf(x.oiUsd / 1e6, 0) + 'M of ' + x.asset).join(' and ') + ' open interest, so the fixing can move the books.');
    }
    const today = d.macro && d.macro.find(m => dayLabel(Date.parse(m.t)) === dayLabel(now) && m.note);
    if (today && /closed/i.test(today.note)) L.push(today.note + ' today, so liquidity is likely to be thinner than usual.');
    return L;
  }

  function headline(d) {
    const B = d.assets.BTC; if (!B || !B.ok) return 'Market data could not be read';
    let h = 'BTC ' + (B.chg24h >= 0 ? 'up ' : 'down ') + nf(Math.abs(B.chg24h), 1) + '% at ' + px('BTC', B.spot);
    const fb = d.funding.filter(f => f.asset === 'BTC');
    if (fb.length) { const avg = fb.reduce((s, f) => s + f.ann, 0) / fb.length; h += avg < 0 ? ', funding negative' : avg < 5 ? ', funding flat' : avg < 15 ? ', funding firm' : ', funding hot'; }
    const bb = d.basis.filter(b => b.asset === 'BTC');
    if (bb.length) h += Math.max(...bb.map(b => b.ann)) < FED.lo ? ', curve below Fed funds' : ', curve at or above Fed funds';
    return h;
  }

  // ---- markup (strings; every value escaped) ----
  function ladder(a, o) {
    if (!o.m30 || !o.ok) return '';
    const lo = o.m30.l, hi = o.m30.h, span = hi - lo || 1, P = v => Math.max(0, Math.min(100, (v - lo) / span * 100));
    const marks = [
      ['30d low', o.m30.l, 'lo'], ['7d low', o.wk.l, 'mid'], ['Yday low', o.yday.l, 'mid'],
      ['Yday high', o.yday.h, 'mid'], ['7d high', o.wk.h, 'mid'], ['30d high', o.m30.h, 'hi']];
    const rows = marks.map(([n, v]) => '<li><span>' + esc(n) + '</span><b>' + esc(px(a, v)) + '</b><em>' + esc(pct((v / o.spot - 1) * 100, 1)) + '</em></li>');
    rows.splice(3, 0, '<li class="now"><span>Spot</span><b>' + esc(px(a, o.spot)) + '</b><em>now</em></li>');
    return '<div class="rail" aria-hidden="true"><i class="band" style="left:' + P(o.wk.l) + '%;width:' + (P(o.wk.h) - P(o.wk.l)) + '%"></i>' +
      '<i class="yd" style="left:' + P(o.yday.l) + '%;width:' + (P(o.yday.h) - P(o.yday.l)) + '%"></i>' +
      '<i class="dot" style="left:' + P(o.spot) + '%"></i></div><div class="rl"><span>' + esc(px(a, lo)) + '</span><span>' + esc(px(a, hi)) + '</span></div>' +
      '<p class="key"><i class="k1"></i>7-day range <i class="k2"></i>yesterday <i class="k3"></i>spot</p><ol class="lv">' + rows.join('') + '</ol>';
  }
  function spark(o) {
    if (!o.closes || o.closes.length < 2) return '';
    const v = o.closes.concat(o.ok ? [o.spot] : []), lo = Math.min(...v), hi = Math.max(...v), W = 300, H = 56;
    const pts = v.map((y, i) => (i / (v.length - 1) * W).toFixed(1) + ',' + (H - 4 - (y - lo) / (hi - lo || 1) * (H - 8)).toFixed(1)).join(' ');
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="30-day closing prices"><polyline points="' + pts + '"/></svg>';
  }
  function assetCard(a, o) {
    if (!o || !o.ok) return '<article class="asset"><h3>' + a + '</h3><p class="warn">' + a + ' spot could not be read from OKX.</p></article>';
    return '<article class="asset"><header><h3>' + a + '<small>/USDT, OKX</small></h3><p class="chg ' + (o.chg24h >= 0 ? 'up' : 'dn') + '">' + esc(pct(o.chg24h)) + ' <small>24h</small></p></header>' +
      '<p class="big">' + esc(px(a, o.spot)) + '</p><p class="sub">Bid ' + esc(nf(o.bid, a === 'BTC' ? 1 : 2)) + ' / Ask ' + esc(nf(o.ask, a === 'BTC' ? 1 : 2)) + ' · 24h range ' + esc(px(a, o.low24h)) + ' to ' + esc(px(a, o.high24h)) +
      ' · 24h volume US$' + esc(nf(o.volUsd / 1e6, 0)) + 'M</p>' + spark(o) + ladder(a, o) + '</article>';
  }
  function fundingTable(d) {
    if (!d.funding.length) return '<p class="warn">Funding could not be read.</p>';
    return '<table><thead><tr><th>Perpetual</th><th>Per 8h</th><th>Annualized</th><th>vs index</th></tr></thead><tbody>' +
      d.funding.map(f => '<tr><td>' + esc(f.asset + ' · ' + f.venue) + '</td><td>' + esc(pct(f.rate8h * 100, 4)) + '</td><td class="n">' + esc(pct(f.ann, 1)) + '</td><td>' + esc(pct(f.premium, 3)) + '</td></tr>').join('') +
      '</tbody></table>';
  }
  function basisBars(d) {
    if (!d.basis.length) return '<p class="warn">Futures could not be read.</p>';
    const mx = Math.max(FED.hi + 0.5, ...d.basis.map(b => b.ann)), W = v => Math.max(0, v) / mx * 100;
    let h = '<div class="bars">';
    for (const a of ASSETS) {
      const rows = d.basis.filter(b => b.asset === a).sort((p, q) => p.expiry - q.expiry || (p.venue > q.venue ? 1 : -1));
      if (!rows.length) continue;
      h += '<h4>' + a + '</h4>' + rows.map(b => '<div class="bar"><span class="lb">' + esc(tenor(b.expiry) + ' · ' + b.venue) + '</span><span class="tr"><i style="width:' + W(b.ann) + '%"></i>' +
        '<s style="left:' + W(FED.lo) + '%;width:' + (W(FED.hi) - W(FED.lo)) + '%"></s></span><b>' + esc(pct(b.ann, 1)) + '</b></div>').join('');
    }
    return h + '</div><p class="key"><i class="k1"></i>annualized basis vs index <i class="k4"></i>Fed funds ' + nf(FED.lo, 2) + '% to ' + nf(FED.hi, 2) + '%</p>';
  }
  function macroList(d) {
    if (!d.macro.length) return '<p class="warn">No dated events left in the saved calendar. It needs updating.</p>';
    return '<ol class="cal">' + d.macro.map(m => '<li><time>' + esc(dayLabel(m.t)) + '<b>' + esc(hm(m.t)) + ' HKT</b></time><div><p>' + esc(m.ev) + '</p>' +
      (m.note ? '<small>' + esc(m.note) + '</small>' : '') + '<small class="src">Checked: ' + m.src.map(s => '<a href="' + esc(s[1]) + '" target="_blank" rel="noopener">' + esc(s[0]) + '</a>').join(', ') + '</small></div></li>').join('') + '</ol>';
  }
  function plainText(d, author) {
    const B = d.assets.BTC || {}, E = d.assets.ETH || {}, t = Date.parse(d.asOf);
    const L = ['MORNING NOTE · ' + hkt(t, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + hm(t) + ' HKT', ''];
    for (const [a, o] of [['BTC', B], ['ETH', E]]) if (o.ok) {
      L.push(a + ' ' + px(a, o.spot) + ' (' + pct(o.chg24h) + ' 24h) | 24h ' + px(a, o.low24h) + '–' + px(a, o.high24h));
      if (o.yday) L.push('  Levels: yday ' + px(a, o.yday.l) + '/' + px(a, o.yday.h) + ' · 7d ' + px(a, o.wk.l) + '/' + px(a, o.wk.h) + ' · 30d ' + px(a, o.m30.l) + '/' + px(a, o.m30.h));
    }
    if (d.funding.length) L.push('', 'Funding (annualized): ' + ASSETS.map(a => a + ' ' + d.funding.filter(f => f.asset === a).map(f => f.venue + ' ' + pct(f.ann, 1)).join(', ')).join(' | '));
    if (d.basis.length) L.push('Basis (annualized): ' + ASSETS.map(a => a + ' ' + d.basis.filter(b => b.asset === a).sort((p, q) => p.expiry - q.expiry).map(b => tenor(b.expiry) + ' ' + b.venue + ' ' + pct(b.ann, 1)).join(', ')).join(' | '));
    L.push('Fed funds ' + nf(FED.lo, 2) + '–' + nf(FED.hi, 2) + '%', '', 'Desk view:');
    d.desk.forEach(s => L.push('• ' + s));
    if (d.macro.length) { L.push('', 'Ahead (HKT):'); d.macro.forEach(m => L.push('• ' + dayLabel(m.t) + ' ' + hm(m.t) + ' ' + m.ev)); }
    L.push('', 'Indicative levels for discussion only. Not investment advice.' + (author ? ' — ' + author : ''));
    return L.join('\n');
  }

  const api = { headline, FED, MACRO, MACRO_CHECKED, fetchRaw, compute, assetCard, fundingTable, basisBars, macroList, plainText, esc, hm, hkt, nf, pct };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Note = api;
})(typeof window !== 'undefined' ? window : globalThis);
