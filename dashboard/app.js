(function() {
  'use strict';
  const R = window.RADAR;
  if (!R || !R.rows || !R.meta) {
    document.getElementById('app').innerHTML = '<div class="error-state"><h2>Data not loaded</h2><p>window.RADAR is missing. Ensure data.js loads before app.js.</p></div>';
    return;
  }
  const rows = R.rows;
  const meta = R.meta;
  const tests = R.tests;
  const coverage = R.coverage;
  const ratios = R.ratios;
  const globalRatio = R.global_ratio;

  let sortKey = 'rank', sortDir = 1;
  let filterCat = '', filterQ = '', filterWL = false, activeTab = 'board';
  let detailSlug = null;

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  function fmtNum(n, decimals = 0) {
    if (n == null) return '—';
    if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(2) + 'K';
    return '$' + n.toLocaleString();
  }
  function fmtPct(n) { if (n == null) return '—'; const s = (n >= 0 ? '+' : '') + n.toFixed(2) + '%'; return '<span class="' + (n >= 0 ? 'pct-pos' : 'pct-neg') + '">' + s + '</span>'; }
  function fmtYears(n) { if (n == null) return '—'; return n.toFixed(2) + 'y'; }
  function fmtMult(n) { if (n == null) return '—'; return n.toFixed(4); }
  function fmtOdds(n) { if (n == null) return '—'; return (n * 100).toFixed(1) + '%'; }
  function fmtUsdHr(n) { if (n == null) return '—'; return '$' + n.toFixed(2) + '/hr'; }

  function getVal(row, key) {
    const v = row[key];
    if (key === 'implied_value_usd') return row.implied_value_usd;
    if (key === 'odds_mid') return row.odds_mid;
    if (key === 'usd_per_hour') return row.usd_per_hour;
    return v;
  }

  function cmp(a, b, key) {
    const va = getVal(a, key), vb = getVal(b, key);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string' && typeof vb === 'string') return va.localeCompare(vb);
    return va - vb;
  }

  function filteredRows() {
    let arr = rows;
    if (activeTab === 'wl') arr = arr.filter(r => r.watchlist);
    if (filterWL) arr = arr.filter(r => r.watchlist);
    if (filterCat) arr = arr.filter(r => r.category === filterCat);
    if (filterQ) {
      const q = filterQ.toLowerCase();
      arr = arr.filter(r => (r.name || '').toLowerCase().includes(q) || (r.slug || '').toLowerCase().includes(q));
    }
    arr.sort((a, b) => sortDir * cmp(a, b, sortKey));
    return arr;
  }

  function renderTable() {
    const tbody = $('#board tbody');
    const arr = filteredRows();
    tbody.innerHTML = arr.map(r => {
      const star = r.watchlist ? '<span class="watchlist-star" title="Watchlist">★</span>' : '';
      const impliedRange = fmtNum(r.implied_low_usd) + ' – ' + fmtNum(r.implied_high_usd);
      const oddsRange = fmtOdds(r.odds_low) + ' – ' + fmtOdds(r.odds_high);
      return '<tr data-slug="' + r.slug + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td class="name-cell">' + (r.name || r.slug) + star + '</td>' +
        '<td>' + (r.category || '—') + '</td>' +
        '<td class="num">' + fmtNum(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtYears(r.age_years) + '</td>' +
        '<td class="num">' + fmtNum(r.implied_value_usd) + ' <span class="muted" style="font-size:11px">(' + impliedRange + ')</span></td>' +
        '<td class="num">' + fmtOdds(r.odds_mid) + ' <span class="muted" style="font-size:11px">(' + oddsRange + ')</span></td>' +
        '<td class="num">' + fmtUsdHr(r.usd_per_hour) + '</td>' +
      '</tr>';
    }).join('');
    $$('#board th[data-sort]').forEach(th => {
      th.classList.remove('sort-asc', 'sort-desc');
      if (th.dataset.sort === sortKey) th.classList.add(sortDir === 1 ? 'sort-asc' : 'sort-desc');
    });
  }

  function renderDetail(slug) {
    const row = rows.find(r => r.slug === slug);
    if (!row) return;
    detailSlug = slug;
    updateHash();
    const panel = $('#detail');
    panel.hidden = false;
    const ratioInfo = ratios.find(r => r.category === row.category) || globalRatio;
    const chains = (row.chains || []).join(', ') || '—';
    const stepsHtml = (row.farm_steps || []).map((s, i) => '<li>' + (i + 1) + '. ' + s + '</li>').join('');
    const verdict = row.usd_per_hour != null ? fmtUsdHr(row.usd_per_hour) : '—';
    const expected = row.implied_value_usd * row.odds_mid * 0.00002;
    const net = expected - (row.farm_cost_usd || 0);
    panel.innerHTML = '<button class="close-detail" aria-label="Close detail">×</button>' +
      '<div class="detail-grid">' +
        '<div class="detail-section"><h4>Protocol</h4>' +
          '<div class="detail-row"><span class="label">Name</span><span class="value">' + (row.name || row.slug) + '</span></div>' +
          '<div class="detail-row"><span class="label">Category</span><span class="value">' + (row.category || '—') + '</span></div>' +
          '<div class="detail-row"><span class="label">Chains</span><span class="value">' + chains + '</span></div>' +
          '<div class="detail-row"><span class="label">Watchlist</span><span class="value">' + (row.watchlist ? 'Yes' : 'No') + '</span></div>' +
          '<div class="detail-row"><span class="label">Coverage</span><span class="value">' + (row.coverage_note || '—') + '</span></div>' +
        '</div>' +
        '<div class="detail-section"><h4>Model Inputs</h4>' +
          '<div class="detail-row"><span class="label">TVL</span><span class="value">' + fmtNum(row.tvl_usd) + '</span></div>' +
          '<div class="detail-row"><span class="label">Ratio used (shrunk)</span><span class="value">' + fmtMult(row.ratio_used) + '</span></div>' +
          '<div class="detail-row"><span class="label">Category median</span><span class="value">' + fmtMult(ratioInfo.median) + '</span></div>' +
          '<div class="detail-row"><span class="label">Category p25 / p75</span><span class="value">' + fmtMult(ratioInfo.p25) + ' / ' + fmtMult(ratioInfo.p75) + '</span></div>' +
          '<div class="detail-row"><span class="label">Growth mult</span><span class="value">' + fmtMult(row.growth_mult) + ' (change_7d: ' + fmtPct(row.change_7d).replace(/<[^>]+>/g, '') + ')</span></div>' +
          '<div class="detail-row"><span class="label">Maturity mult</span><span class="value">' + fmtMult(row.maturity_mult) + ' (age: ' + fmtYears(row.age_years) + ')</span></div>' +
        '</div>' +
        '<div class="detail-section"><h4>Implied Value</h4>' +
          '<div class="detail-row"><span class="label">Base</span><span class="value">' + fmtNum(row.implied_value_usd) + '</span></div>' +
          '<div class="detail-row"><span class="label">Low (p25)</span><span class="value">' + fmtNum(row.implied_low_usd) + '</span></div>' +
          '<div class="detail-row"><span class="label">High (p75)</span><span class="value">' + fmtNum(row.implied_high_usd) + '</span></div>' +
        '</div>' +
        '<div class="detail-section"><h4>Token Odds</h4>' +
          '<div class="detail-row"><span class="label">Mid (cohort share)</span><span class="value">' + fmtOdds(row.odds_mid) + '</span></div>' +
          '<div class="detail-row"><span class="label">Low (Wilson 95%)</span><span class="value">' + fmtOdds(row.odds_low) + '</span></div>' +
          '<div class="detail-row"><span class="label">High (Wilson 95%)</span><span class="value">' + fmtOdds(row.odds_high) + '</span></div>' +
          '<div class="detail-row"><span class="label">Method</span><span class="value">Peer cohort (category × age band), fallback to category/all-ages, then age-band/all-cats, then global</span></div>' +
        '</div>' +
        '<div class="detail-section"><h4>Farm Plan</h4>' +
          '<ul class="farm-steps">' + stepsHtml + '</ul>' +
          '<div class="detail-row" style="margin-top:8px;border-top:1px solid var(--border);padding-top:8px"><span class="label">Total cost (gas+bridge)</span><span class="value">' + fmtNum(row.farm_cost_usd) + '</span></div>' +
          '<div class="detail-row"><span class="label">Total hours</span><span class="value">' + (row.farm_hours || 0) + 'h</span></div>' +
        '</div>' +
        '<div class="detail-section"><h4>Verdict</h4>' +
          '<div class="detail-row"><span class="label">Implied × odds_mid × haircut</span><span class="value">' + fmtNum(Math.round(expected)) + '</span></div>' +
          '<div class="detail-row"><span class="label">Net (expected − cost)</span><span class="value">' + fmtNum(Math.round(net)) + '</span></div>' +
          '<div class="detail-row"><span class="label">$/hour</span><span class="value" style="color:var(--accent);font-weight:600;font-size:16px">' + verdict + '</span></div>' +
          '<div class="detail-row"><span class="label">Formula</span><span class="value">(implied × odds_mid × 0.00002 − cost) / hours</span></div>' +
        '</div>' +
      '</div>';
    panel.scrollIntoView({ behavior: 'auto', block: 'start' });
  }

  function closeDetail() {
    detailSlug = null;
    $('#detail').hidden = true;
    updateHash();
  }

  function renderCategories() {
    const cats = [...new Set(rows.map(r => r.category))].sort();
    const sel = $('#cat-filter');
    cats.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c; opt.textContent = c; sel.appendChild(opt);
    });
  }

  function renderTests() {
    const wf = tests.walk_forward;
    const loo = tests.leave_one_out;
    function renderTestBody(test, isWF) {
      const tbody = $('#test-table tbody');
      const baseline = test.baseline;
      const full = test.full;
      const liftMed = test.lift_med;
      const liftMean = test.lift_mean;
      let html = '';
      if (isWF) {
        test.ablation.forEach(a => {
          const cls = a.name === 'FULL' ? 'full-row' : (a.name === 'ratio-only' ? 'baseline' : '');
          html += '<tr class="' + cls + '"><td>' + a.name + '</td><td class="num">' + a.med.toFixed(4) + '</td><td class="num">' + a.mean.toFixed(4) + '</td><td class="num">' + a.spearman.toFixed(3) + '</td><td class="num">' + (a.name === 'FULL' ? liftMed.toFixed(2) + 'x' : '—') + '</td></tr>';
        });
      } else {
        html += '<tr class="baseline"><td>Baseline (TVL only)</td><td class="num">' + baseline.med.toFixed(4) + '</td><td class="num">' + baseline.mean.toFixed(4) + '</td><td class="num">' + baseline.spearman.toFixed(3) + '</td><td class="num">—</td></tr>';
        html += '<tr class="full-row"><td>FULL</td><td class="num">' + full.med.toFixed(4) + '</td><td class="num">' + full.mean.toFixed(4) + '</td><td class="num">' + full.spearman.toFixed(3) + '</td><td class="num">' + liftMed.toFixed(2) + 'x</td></tr>';
      }
      tbody.innerHTML = html;
    }
    renderTestBody(wf, true);
    $('#test-note').textContent = 'Walk-forward: train n=' + wf.train_n + ' (listed ≤' + wf.cut + '), test n=' + wf.test_n + '. Leave-one-out: n=' + loo.n + '. Growth at 0.10 neutral; weights 0.3–0.5 failed WF. Maturity carries lift. Mean |log err| and Spearman do NOT improve — heavy-tailed ratio distribution dominates mean.';

    $$('.test-tabs button').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('.test-tabs button').forEach(b => b.setAttribute('aria-selected', 'false'));
        btn.setAttribute('aria-selected', 'true');
        renderTestBody(btn.dataset.test === 'wf' ? wf : loo, btn.dataset.test === 'wf');
      });
    });
  }

  function renderCoverage() {
    const c = coverage;
    const body = $('#cov-body');
    body.innerHTML = [
      ['Watchlist (ranked)', c.watchlist],
      ['Below-floor authentic (ranked)', c.below_floor_authentic],
      ['Below-floor excluded', c.below_floor_excluded],
      ['Above-floor excluded (house rule)', c.above_floor_excluded],
      ['Token-bearing (set aside)', c.token_bearing],
      ['Total', c.total]
    ].map(([label, val]) => '<tr><td>' + label + '</td><td class="num">' + val.toLocaleString() + '</td></tr>').join('');
  }

  function renderFormula() {
    $('#formula').textContent = meta.model.formula + '\n\nhaircut = 0.10 (airdrop pool) × 1/5000 (farmer share) = 0.00002';
  }

  function updateHash() {
    const parts = [];
    if (activeTab !== 'board') parts.push('tab=' + activeTab);
    if (filterCat) parts.push('cat=' + encodeURIComponent(filterCat));
    if (filterQ) parts.push('q=' + encodeURIComponent(filterQ));
    if (filterWL) parts.push('wl=1');
    if (detailSlug) parts.push('detail=' + encodeURIComponent(detailSlug));
    const hash = parts.length ? '#' + parts.join('&') : '';
    if (window.location.hash !== hash) history.replaceState(null, '', hash);
  }

  function parseHash() {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const params = new URLSearchParams(hash.replace(/&/g, '&'));
    if (params.has('tab')) activeTab = params.get('tab');
    if (params.has('cat')) filterCat = params.get('cat');
    if (params.has('q')) filterQ = params.get('q');
    if (params.has('wl')) filterWL = params.get('wl') === '1';
    if (params.has('detail')) detailSlug = params.get('detail');
    syncUIFromState();
  }

  function parseQuery() {
    const params = new URLSearchParams(window.location.search);
    const shot = params.get('shot');
    if (shot === 'detail' && rows[0]) detailSlug = rows[0].slug;
    else if (shot === 'filtered') filterCat = 'Lending';
    else if (shot === 'board') { /* default */ }
  }

  function syncUIFromState() {
    $('#search').value = filterQ;
    $('#cat-filter').value = filterCat;
    $('#wl-only').checked = filterWL;
    $$('.tabs button').forEach(btn => {
      btn.setAttribute('aria-selected', btn.dataset.tab === activeTab);
    });
    if (detailSlug) renderDetail(detailSlug);
    renderTable();
  }

  function init() {
    renderCategories();
    renderFormula();
    renderTests();
    renderCoverage();
    parseQuery();
    parseHash();
    syncUIFromState();

    $('#search').addEventListener('input', e => { filterQ = e.target.value; updateHash(); renderTable(); });
    $('#cat-filter').addEventListener('change', e => { filterCat = e.target.value; updateHash(); renderTable(); });
    $('#wl-only').addEventListener('change', e => { filterWL = e.target.checked; updateHash(); renderTable(); });
    $$('.tabs button').forEach(btn => btn.addEventListener('click', () => { activeTab = btn.dataset.tab; updateHash(); renderTable(); }));
    $('#board tbody').addEventListener('click', e => { const tr = e.target.closest('tr'); if (tr) renderDetail(tr.dataset.slug); });
    $('#board thead').addEventListener('click', e => { const th = e.target.closest('th[data-sort]'); if (th) { const key = th.dataset.sort; if (key === sortKey) sortDir *= -1; else { sortKey = key; sortDir = 1; } renderTable(); updateHash(); } });
    $('#detail').addEventListener('click', e => { if (e.target.classList.contains('close-detail')) closeDetail(); });
    window.addEventListener('hashchange', parseHash);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();