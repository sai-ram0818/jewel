/* Dashboard (§6.1): counters, 14-day chart, latest certificates, cert-ID boxes. */
(function () {
  'use strict';
  var esc = LAB.esc;

  function kpi(label, value, icon, foot) {
    return '<div class="kpi"><div class="kpi-top"><span class="kpi-label">' + esc(label) + '</span>'
      + '<span class="kpi-icon">' + icon + '</span></div>'
      + '<div class="kpi-value">' + esc(String(value)) + '</div>'
      + (foot || '') + '</div>';
  }

  var ICON = {
    cert: '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h5"/></svg>',
    week: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    users: '<svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>',
    doc: '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>'
  };

  LAB.page('/lab', async function (host) {
    LAB.setTitle('Dashboard', LAB.state.lab.name);
    var d = await SJ.api('/api/dashboard');

    var max = Math.max.apply(null, d.last_14_days.map(function (x) { return x.count; }).concat([1]));
    var bars = d.last_14_days.map(function (x) {
      var hpx = Math.round((x.count / max) * 78);
      var day = x.date.slice(8) + '/' + x.date.slice(5, 7);
      return '<span class="bar" title="' + esc(day + ': ' + x.count) + '">'
        + '<strong>' + (x.count || '') + '</strong>'
        + '<i class="' + (x.count ? '' : 'zero') + '" style="height:' + Math.max(hpx, 3) + 'px"></i>'
        + '<span>' + esc(day) + '</span></span>';
    }).join('');

    var rows = d.latest_certificates.map(function (c) {
      return '<tr><td><a class="row-link" data-link href="/finish/' + c.id + '">'
        + '<span class="mono-code">' + esc(c.cert_no) + '</span>'
        + '<span class="long-code">' + esc(c.long_code) + '</span></a></td>'
        + '<td>' + esc(c.customer_name) + '</td>'
        + '<td><div class="desc-cell">' + esc(c.description || '—') + '</div></td>'
        + '<td>' + LAB.statusPill(c.status) + '</td>'
        + '<td class="mono">' + esc(LAB.fmtDateTime(c.date)) + '</td></tr>';
    }).join('');

    host.innerHTML =
      '<div class="quick-row">'
      + '<a class="btn-mini gold" data-link href="/all?new=1">New certificate</a>'
      + '<a class="btn-mini" data-link href="/all">All certificates</a>'
      + '<a class="btn-mini" data-link href="/receipts">Reception</a>'
      + '<a class="btn-mini" data-link href="/dumpusers">Customers</a>'
      + '<a class="btn-mini" data-link href="/reports">Reports</a>'
      + '</div>'

      + '<div class="kpis">'
      + kpi('Certificates today', d.certificates_today, ICON.cert)
      + kpi('This week', d.certificates_week, ICON.week)
      + kpi('This month', d.certificates_month, ICON.week)
      + kpi('This year', d.certificates_year, ICON.cert)
      + '</div>'

      + '<div class="kpis">'
      + kpi('All certificates', d.certificates_all, ICON.cert)
      + kpi('Customers', d.customers, ICON.users)
      + kpi('Documents today', d.documents_today, ICON.doc)
      + kpi('Package used', d.package_used_pct + '%', ICON.cert,
        '<div class="meter"><span style="width:' + Math.min(d.package_used_pct, 100) + '%"></span></div>'
        + '<div class="kpi-foot">' + (d.plan && d.plan.quota
          ? esc(d.plan.used + ' of ' + d.plan.quota + ' · ' + d.plan.name)
          : 'No certificate quota set') + '</div>')
      + '</div>'

      + '<div class="card">'
      + '<div class="card-head"><h3>Last 14 days</h3><span class="pill pill-gold">'
      + d.last_14_days_total + ' certificate' + (d.last_14_days_total === 1 ? '' : 's') + '</span></div>'
      + '<div class="spark">' + bars + '</div>'
      + '</div>'

      + '<div class="grid-2" style="margin-top:16px">'
      + '<div class="card"><div class="card-head"><h3>Certificate management</h3></div>'
      + '<div class="cert-box">'
      + '<form data-act="view"><input class="f-input" name="q" placeholder="View certificate — ID, short code or alpax" required>'
      + '<button class="btn-mini gold" type="submit">Submit</button></form>'
      + '<form data-act="edit"><input class="f-input" name="q" placeholder="Edit certificate — ID, short code or alpax" required>'
      + '<button class="btn-mini" type="submit">Submit</button></form>'
      + '</div></div>'

      + '<div class="card"><div class="card-head"><h3>Plan</h3></div>'
      + '<dl class="notes-list">'
      + '<dt>Lab</dt><dd>' + esc(LAB.state.lab.name) + '</dd>'
      + '<dt>Lab code</dt><dd>' + esc(LAB.state.lab.lab_code) + '</dd>'
      + '<dt>Certificate prefix</dt><dd>' + esc(LAB.state.lab.cert_prefix) + '</dd>'
      + '<dt>Plan</dt><dd>' + esc((d.plan && d.plan.name) || '—') + '</dd>'
      + '</dl></div>'
      + '</div>'

      + '<div class="card" style="margin-top:16px">'
      + '<div class="card-head"><h3>Latest certificates</h3>'
      + '<a class="linkish" data-link href="/all">View all</a></div>'
      + (rows
        ? '<div class="table-wrap"><table class="table"><thead><tr><th>Certificate</th><th>Customer</th>'
          + '<th>Description</th><th>Status</th><th>Date</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : LAB.empty('No certificates yet', 'Create one from Reception or with + New certificate.'))
      + '</div>';

    host.querySelectorAll('.cert-box form').forEach(function (f) {
      f.onsubmit = async function (e) {
        e.preventDefault();
        var q = f.q.value.trim();
        if (!q) return;
        try {
          var hit = await SJ.api('/api/certificates/resolve?q=' + encodeURIComponent(q));
          if (f.getAttribute('data-act') === 'view') location.href = '/cert/' + hit.cert_no;
          else LAB.navigate('/finish/' + hit.id);
        } catch (err) {
          SJ.toast(err.message || 'No certificate matches that id', 'error');
        }
      };
    });
  });
})();
