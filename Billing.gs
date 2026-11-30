/* ============================================================
   MONTHLY BILLING  (Billing.gs)
   One extra file in the "Jade Automation" Apps Script project.
   Code.gs does NOT need any change: this file teaches the existing
   doPost the new "sendMonthlyBilling" action by itself (see the
   bottom of this file), and still uses Code.gs's own PIN check.

   The app's BILLING button sends {year, month} (month is 0 = January
   … 11 = December). This builds a PDF of that month and emails it:
     • Summary: opening balance, total inflow, total outflow, closing balance
     • Outflow breakdown by purpose, inflow breakdown by source
     • Every transaction, oldest first, with the running balance

   The numbers come from getState(), the same list the app shows,
   so the PDF always matches what Jade sees on her phone.
============================================================ */

// Who receives the billing email.
// Leave empty ('') to send it to the Google account that owns this script.
// For more than one person: 'first@gmail.com, second@gmail.com'
var BILLING_TO = '';

var BILLING_MONTHS_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

/* Called by the app (through doPost) or from the editor.
   state = the app's data, if already loaded; otherwise getState() is used. */
function sendMonthlyBilling(req, state) {
  req = req || {};
  var y = parseInt(req.year, 10), m = parseInt(req.month, 10);
  if (isNaN(y) || isNaN(m) || m < 0 || m > 11 || y < 2000 || y > 2100) {
    throw new Error('Pick a valid month');
  }
  var now = new Date();
  if (y * 12 + m > now.getFullYear() * 12 + now.getMonth()) {
    throw new Error('That month has not started yet');
  }

  var report = buildBillingReport_(billingRows_(state), y, m, now);
  if (!report.count) throw new Error('No transactions in ' + report.label);

  var pdf = Utilities.newBlob(billingPdfHtml_(report), 'text/html', 'billing.html')
    .getAs('application/pdf')
    .setName('Jade Expense Billing - ' + report.label + '.pdf');

  var to = String(BILLING_TO || '').trim() || Session.getEffectiveUser().getEmail();
  if (!to) throw new Error('No email address — fill in BILLING_TO in Billing.gs');

  MailApp.sendEmail({
    to: to,
    subject: 'Jade’s expense billing — ' + report.label,
    htmlBody: billingEmailHtml_(report),
    attachments: [pdf],
    name: 'My Wallet'
  });

  return { to: to, label: report.label, count: report.count,
           inflow: report.inflow, outflow: report.outflow };
}

/* Run this once from the editor (select it, press Run).
   It approves the email permission and sends last month's billing to you. */
function testBilling() {
  var d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  var r = sendMonthlyBilling({ year: d.getFullYear(), month: d.getMonth() });
  Logger.log('Sent ' + r.label + ' (' + r.count + ' transactions) to ' + r.to);
  return r;
}

/* ---------- data ---------- */

function billingRows_(state) {
  if (!state) {
    if (typeof getState !== 'function') throw new Error('getState() is missing from this project');
    state = getState();
  }
  var list = (state || {}).txns || [];
  var rows = [];
  for (var i = 0; i < list.length; i++) {
    var t = list[i];
    if (!t) continue;
    var d = billingDate_(t.date);
    if (!d) continue;
    rows.push({
      date: d,
      income: billingNum_(t.income),
      expense: billingNum_(t.expense),
      type: String(t.type == null ? '' : t.type).trim() || '—',
      balance: (t.balance === '' || t.balance == null || isNaN(Number(t.balance))) ? null : Number(t.balance),
      order: list.length - i            // the app lists newest first
    });
  }
  rows.sort(function (a, b) {
    var da = billingDay_(a.date), db = billingDay_(b.date);
    return da - db || a.order - b.order;
  });
  return rows;
}

function buildBillingReport_(rows, y, m, now) {
  var start = new Date(y, m, 1), end = new Date(y, m + 1, 1);
  var before = [], inMonth = [];
  rows.forEach(function (r) {
    if (r.date < start) before.push(r);
    else if (r.date < end) inMonth.push(r);
  });

  var inflow = 0, outflow = 0;
  inMonth.forEach(function (r) { inflow += r.income; outflow += r.expense; });

  // opening balance = balance just before this month's first transaction
  var opening = null;
  if (inMonth.length && inMonth[0].balance != null) {
    opening = inMonth[0].balance - inMonth[0].income + inMonth[0].expense;
  } else if (before.length && before[before.length - 1].balance != null) {
    opening = before[before.length - 1].balance;
  }

  // running balance: use the sheet's own balance, fill any gaps by adding up
  var run = opening, ledger = [];
  inMonth.forEach(function (r) {
    if (r.balance != null) run = r.balance;
    else if (run != null) run = run + r.income - r.expense;
    ledger.push({ date: r.date, type: r.type, income: r.income, expense: r.expense, balance: run });
  });
  var closing = ledger.length ? ledger[ledger.length - 1].balance
    : (opening == null ? null : opening);

  var isCurrent = (y === now.getFullYear() && m === now.getMonth());
  var daysInMonth = new Date(y, m + 1, 0).getDate();
  var daysCounted = isCurrent ? now.getDate() : daysInMonth;

  return {
    label: BILLING_MONTHS_[m] + ' ' + y,
    monthName: BILLING_MONTHS_[m],
    year: y,
    periodText: BILLING_MONTHS_[m].slice(0, 3) + ' 1 – ' +
      BILLING_MONTHS_[m].slice(0, 3) + ' ' + (isCurrent ? now.getDate() : daysInMonth) + ', ' + y,
    isCurrent: isCurrent,
    generated: billingStamp_(now),
    count: inMonth.length,
    inflow: inflow,
    outflow: outflow,
    net: inflow - outflow,
    opening: opening,
    closing: closing,
    perDay: daysCounted ? outflow / daysCounted : 0,
    daysCounted: daysCounted,
    outGroups: billingGroups_(inMonth, 'expense', outflow),
    inGroups: billingGroups_(inMonth, 'income', inflow),
    ledger: ledger
  };
}

/* "Allowance: Nov 14, 2026" and "Allowance: Nov 1 to Nov 5" both count as "Allowance" */
function billingGroups_(rows, field, total) {
  var map = {}, list = [];
  rows.forEach(function (r) {
    var amt = r[field];
    if (!amt) return;
    var name = String(r.type).split(':')[0].trim() || r.type;
    var key = name.toLowerCase();
    if (!map[key]) { map[key] = { name: name, amount: 0, count: 0 }; list.push(map[key]); }
    map[key].amount += amt;
    map[key].count++;
  });
  list.sort(function (a, b) { return b.amount - a.amount; });
  list.forEach(function (g) { g.share = total ? g.amount / total : 0; });
  return list;
}

/* ---------- PDF ---------- */

function billingPdfHtml_(r) {
  var V = '#4C1D95', V3 = '#7C3AED', LIL = '#EDE9FE', LINE = '#E4DEF5', MUTED = '#6B6385',
      GREEN = '#047857', RED = '#B91C1C', INK = '#1E1B2E';
  var h = [];
  h.push('<html><head><meta charset="utf-8"><style>',
    'body{font-family:Arial,Helvetica,sans-serif;color:' + INK + ';font-size:10.5pt;margin:0}',
    'table{border-collapse:collapse}',
    '.sec{font-size:12pt;font-weight:bold;color:' + V + ';margin:22px 0 8px 0}',
    '.note{font-size:8.5pt;color:' + MUTED + '}',
    '.grid{width:100%}',
    '.grid th{background:' + V + ';color:#FFFFFF;font-size:8.5pt;text-align:left;padding:7px 8px;letter-spacing:.5px}',
    '.grid td{padding:6px 8px;border-bottom:1px solid ' + LINE + ';font-size:9.5pt;vertical-align:top}',
    '.grid tr.z td{background:#F8F6FE}',
    '.grid tr.tot td{background:' + LIL + ';font-weight:bold;border-bottom:2px solid ' + V3 + '}',
    '.r{text-align:right}.c{text-align:center}',
    '.in{color:' + GREEN + '}.out{color:' + RED + '}',
    '</style></head><body>');

  // header band
  h.push('<table width="100%"><tr><td style="background:' + V + ';padding:18px 20px;color:#FFFFFF">',
    '<div style="font-size:8.5pt;letter-spacing:2px;color:#C4B5FD;font-weight:bold">MONTHLY EXPENSE BILLING</div>',
    '<div style="font-size:22pt;font-weight:bold;margin-top:4px">' + billingEsc_(r.label) + '</div>',
    '<div style="font-size:10pt;color:#DDD6FE;margin-top:2px">Jade Valerie’s Expenses</div>',
    '</td><td style="background:' + V + ';padding:18px 20px;color:#DDD6FE;text-align:right;font-size:9pt;vertical-align:bottom">',
    'Period: <b style="color:#FFFFFF">' + billingEsc_(r.periodText) + '</b><br>',
    'Generated: ' + billingEsc_(r.generated),
    '</td></tr></table>');

  if (r.isCurrent) {
    h.push('<p style="background:#FEF3C7;color:#92400E;padding:8px 12px;font-size:9pt;margin:12px 0 0 0">',
      'This month is still in progress. Figures cover up to ' + billingEsc_(r.periodText) + '.</p>');
  }

  // summary tiles
  h.push('<div class="sec">Summary</div>',
    '<table width="100%"><tr>',
    billingTile_('Opening balance', r.opening == null ? '—' : billingPeso_(r.opening, true), INK, LIL),
    '<td width="8"></td>',
    billingTile_('Total inflow', '+ ' + billingPeso_(r.inflow), GREEN, '#ECFDF5'),
    '<td width="8"></td>',
    billingTile_('Total outflow', '- ' + billingPeso_(r.outflow), RED, '#FEF2F2'),
    '<td width="8"></td>',
    billingTile_('Closing balance', r.closing == null ? '—' : billingPeso_(r.closing, true), INK, LIL),
    '</tr></table>',
    '<table width="100%" style="margin-top:8px"><tr>',
    '<td class="note" style="padding:6px 2px">Net change: <b style="color:' + (r.net < 0 ? RED : GREEN) + '">' +
      (r.net < 0 ? '- ' : '+ ') + billingPeso_(r.net) + '</b></td>',
    '<td class="note c" style="padding:6px 2px">Transactions: <b style="color:' + INK + '">' + r.count + '</b></td>',
    '<td class="note r" style="padding:6px 2px">Average outflow per day: <b style="color:' + INK + '">' +
      billingPeso_(r.perDay) + '</b> (' + r.daysCounted + ' days)</td>',
    '</tr></table>');

  // breakdowns
  h.push('<div class="sec">Outflow by purpose</div>', billingGroupTable_(r.outGroups, r.outflow, 'Purpose', V3, LIL, 'out'));
  h.push('<div class="sec">Inflow by source</div>', billingGroupTable_(r.inGroups, r.inflow, 'Source', '#059669', '#D1FAE5', 'in'));

  // chronological ledger
  h.push('<div class="sec">All transactions (oldest first)</div>',
    '<table class="grid" width="100%"><tr>',
    '<th width="5%" class="c">#</th><th width="15%">DATE</th><th>PURPOSE</th>',
    '<th width="14%" class="r">INFLOW (PHP)</th><th width="14%" class="r">OUTFLOW (PHP)</th><th width="15%" class="r">BALANCE (PHP)</th></tr>');
  if (r.opening != null) {
    h.push('<tr><td></td><td class="note">' + billingEsc_(r.monthName.slice(0, 3)) + ' 1</td>',
      '<td class="note"><i>Opening balance</i></td><td></td><td></td>',
      '<td class="r note">' + billingAmt_(r.opening, true) + '</td></tr>');
  }
  r.ledger.forEach(function (t, i) {
    h.push('<tr' + (i % 2 ? ' class="z"' : '') + '>',
      '<td class="c note">' + (i + 1) + '</td>',
      '<td>' + billingEsc_(billingShortDate_(t.date)) + '</td>',
      '<td>' + billingEsc_(t.type) + '</td>',
      '<td class="r in">' + (t.income ? billingAmt_(t.income) : '') + '</td>',
      '<td class="r out">' + (t.expense ? billingAmt_(t.expense) : '') + '</td>',
      '<td class="r">' + (t.balance == null ? '—' : billingAmt_(t.balance, true)) + '</td></tr>');
  });
  h.push('<tr class="tot"><td></td><td colspan="2">TOTAL</td>',
    '<td class="r in">' + billingAmt_(r.inflow) + '</td>',
    '<td class="r out">' + billingAmt_(r.outflow) + '</td>',
    '<td class="r">' + (r.closing == null ? '—' : billingAmt_(r.closing, true)) + '</td></tr></table>');

  h.push('<p class="note" style="margin-top:18px">Prepared automatically by My Wallet from the Google Sheet records. ',
    'Amounts are in Philippine pesos (PHP). A minus sign on a balance means it is below zero.</p>',
    '</body></html>');
  return h.join('');
}

function billingTile_(label, value, color, bg) {
  return '<td width="23%" style="background:' + bg + ';padding:11px 12px;border:1px solid #E4DEF5">' +
    '<div style="font-size:7.5pt;letter-spacing:1px;color:#6B6385;font-weight:bold">' + label.toUpperCase() + '</div>' +
    '<div style="font-size:13pt;font-weight:bold;margin-top:5px;color:' + color + '">' + value + '</div></td>';
}

function billingGroupTable_(groups, total, title, barColor, barBg, cls) {
  if (!groups.length) return '<p class="note">None this month.</p>';
  var h = ['<table class="grid" width="100%"><tr><th>' + title.toUpperCase() + '</th>',
    '<th width="9%" class="c">TIMES</th><th width="17%" class="r">AMOUNT (PHP)</th>',
    '<th width="9%" class="r">SHARE</th><th width="22%">&nbsp;</th></tr>'];
  groups.forEach(function (g, i) {
    var pct = Math.round(g.share * 100), w = Math.max(1, Math.min(100, Math.round(g.share * 100)));
    h.push('<tr' + (i % 2 ? ' class="z"' : '') + '>',
      '<td><b>' + billingEsc_(g.name) + '</b></td>',
      '<td class="c">' + g.count + '</td>',
      '<td class="r ' + cls + '">' + billingAmt_(g.amount) + '</td>',
      '<td class="r">' + pct + '%</td>',
      '<td style="vertical-align:middle"><table width="100%"><tr>',
      '<td width="' + w + '%" style="background:' + barColor + ';height:7px;padding:0;border:0"></td>',
      (w < 100 ? '<td style="background:' + barBg + ';height:7px;padding:0;border:0"></td>' : ''),
      '</tr></table></td></tr>');
  });
  h.push('<tr class="tot"><td>TOTAL</td><td class="c">' +
    groups.reduce(function (s, g) { return s + g.count; }, 0) + '</td>',
    '<td class="r ' + cls + '">' + billingAmt_(total) + '</td><td class="r">100%</td><td></td></tr></table>');
  return h.join('');
}

/* ---------- email body ---------- */

function billingEmailHtml_(r) {
  var top = r.outGroups.slice(0, 3).map(function (g) {
    return '<li>' + billingEsc_(g.name) + ': <b>₱' + billingAmt_(g.amount) + '</b> (' +
      Math.round(g.share * 100) + '%)</li>';
  }).join('');
  return '<div style="font-family:Arial,Helvetica,sans-serif;color:#1E1B2E;max-width:520px">' +
    '<div style="background:#4C1D95;color:#FFFFFF;padding:16px 18px;border-radius:12px 12px 0 0">' +
    '<div style="font-size:11px;letter-spacing:2px;color:#C4B5FD;font-weight:bold">MONTHLY EXPENSE BILLING</div>' +
    '<div style="font-size:22px;font-weight:bold;margin-top:4px">' + billingEsc_(r.label) + '</div></div>' +
    '<div style="border:1px solid #E4DEF5;border-top:0;padding:16px 18px;border-radius:0 0 12px 12px">' +
    '<p style="margin:0 0 12px 0">Hi! Here is Jade’s expense billing for <b>' + billingEsc_(r.label) + '</b>' +
    (r.isCurrent ? ' (so far)' : '') + '.</p>' +
    '<table style="border-collapse:collapse;width:100%;font-size:14px">' +
    '<tr><td style="padding:5px 0;color:#6B6385">Total inflow</td><td style="text-align:right;color:#047857"><b>+ ₱' + billingAmt_(r.inflow) + '</b></td></tr>' +
    '<tr><td style="padding:5px 0;color:#6B6385">Total outflow</td><td style="text-align:right;color:#B91C1C"><b>- ₱' + billingAmt_(r.outflow) + '</b></td></tr>' +
    '<tr><td style="padding:5px 0;color:#6B6385;border-top:1px solid #E4DEF5">Closing balance</td><td style="text-align:right;border-top:1px solid #E4DEF5"><b>' +
    (r.closing == null ? '—' : (r.closing < 0 ? '-' : '') + '₱' + billingAmt_(Math.abs(r.closing))) + '</b></td></tr></table>' +
    (top ? '<p style="margin:14px 0 4px 0;color:#6B6385">Biggest spending:</p><ul style="margin:0;padding-left:20px">' + top + '</ul>' : '') +
    '<p style="margin:14px 0 0 0">The attached PDF lists all ' + r.count + ' transactions in date order, with the full breakdown.</p>' +
    '</div></div>';
}

/* ---------- helpers ---------- */

function billingDate_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number') return new Date(v);
  var s = String(v == null ? '' : v).trim();
  if (!s) return null;
  var iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3]);
  var mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (mdy) return new Date(+mdy[3], +mdy[1] - 1, +mdy[2]);
  var t = Date.parse(s);
  return isNaN(t) ? null : new Date(t);
}
function billingDay_(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
function billingNum_(v) { var n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; }
function billingAmt_(n, signed) {
  n = Number(n) || 0;
  var neg = n < 0, s = Math.abs(n).toFixed(2).split('.');
  return (signed && neg ? '-' : '') + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + s[1];
}
function billingPeso_(n, signed) { return 'PHP ' + billingAmt_(signed ? n : Math.abs(n), signed); }
function billingShortDate_(d) {
  return BILLING_MONTHS_[d.getMonth()].slice(0, 3) + ' ' + d.getDate() + ', ' + d.getFullYear();
}
function billingStamp_(d) {
  var h = d.getHours(), mm = ('0' + d.getMinutes()).slice(-2);
  return billingShortDate_(d) + ', ' + (h % 12 || 12) + ':' + mm + (h < 12 ? ' AM' : ' PM');
}
function billingEsc_(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* ---------- connects the app's BILLING button (no change to Code.gs needed) ----------
   Wraps the doPost in Code.gs: a "sendMonthlyBilling" request is handled here,
   every other request goes to the original doPost exactly as before.
   The PIN is checked by the original doPost (by asking it for getState with the
   same PIN), and the data it returns is what goes into the PDF. */
(function installBillingRoute_() {
  if (typeof doPost !== 'function' || doPost.billingRoute_) return;
  var original = doPost;
  var routed = function (e) {
    var body = null;
    try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { body = null; }
    if (!body || body.action !== 'sendMonthlyBilling') return original.apply(this, arguments);
    try {
      var probeText = JSON.stringify({ action: 'getState', args: [], pin: body.pin });
      var probe = original({
        postData: { contents: probeText, type: 'text/plain', length: probeText.length, name: 'postData' },
        parameter: {}, parameters: {}, queryString: '', contentLength: probeText.length, contextPath: ''
      });
      var reply = JSON.parse(probe && typeof probe.getContent === 'function' ? probe.getContent() : String(probe));
      if (!reply || !reply.ok) return billingJson_(reply || { ok: false, error: 'Could not check the PIN' });
      var args = body.args || [];
      return billingJson_({ ok: true, data: sendMonthlyBilling(args[0] || {}, reply.data) });
    } catch (err) {
      return billingJson_({ ok: false, error: (err && err.message) || String(err) });
    }
  };
  routed.billingRoute_ = true;
  doPost = routed;
})();

function billingJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
