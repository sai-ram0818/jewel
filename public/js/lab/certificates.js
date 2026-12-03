/* Certificates list (§6.2), the Verify tab (§9), and "+ New certificate" (§6.7). */
(function () {
  'use strict';
  var esc = LAB.esc;
  var TYPES = ['GS', 'LD', 'JD', 'RD'];
  var COLUMNS = [
    { key: 'serial_no', label: 'No.', on: true },
    { key: 'cert_no', label: 'Certificate', on: true, always: true },
    { key: 'alpax_code', label: 'Alpax code', on: false },
    { key: 'customer', label: 'Customer', on: true },
    { key: 'description', label: 'Description', on: true },
    { key: 'weight_g', label: 'Weight', on: true },
    { key: 'report_format', label: 'Format', on: true },
    { key: 'status', label: 'Status', on: true },
    { key: 'date', label: 'Date', on: true }
  ];

  function savedColumns() {
    try {
      var raw = JSON.parse(localStorage.getItem('igii-cols') || 'null');
      if (raw) COLUMNS.forEach(function (c) { if (raw[c.key] !== undefined) c.on = !!raw[c.key] || !!c.always; });
    } catch (e) { /* defaults are fine */ }
    return COLUMNS;
  }

  function storeColumns() {
    var map = {};
    COLUMNS.forEach(function (c) { map[c.key] = c.on; });
    try { localStorage.setItem('igii-cols', JSON.stringify(map)); } catch (e) { /* ignore */ }
  }

  function cell(c, key) {
    switch (key) {
      case 'serial_no': return '<td class="mono">' + c.serial_no + '</td>';
      case 'cert_no': return '<td><a class="row-link" data-link href="/finish/' + c.id + '">'
        + '<span class="mono-code">' + esc(c.cert_no) + '</span>'
        + '<span class="long-code">' + esc(c.long_code) + '</span></a></td>';
      case 'alpax_code': return '<td class="mono">' + esc(c.alpax_code) + '</td>';
      case 'customer': return '<td><a class="row-link" data-link href="/all?customer=' + c.customer.id + '">'
        + esc(c.customer.name) + '</a></td>';
      case 'description': return '<td><div class="desc-cell">' + esc(c.description || '—') + '</div></td>';
      case 'weight_g': return '<td class="mono">' + (c.weight_g !== null ? esc(LAB.num(c.weight_g)) + ' g' : '—') + '</td>';
      case 'report_format': return '<td>' + esc(c.report_format || '—') + '</td>';
      case 'status': return '<td>' + LAB.statusPill(c.status) + '</td>';
      case 'date': return '<td class="mono">' + esc(c.date_display) + '</td>';
      default: return '<td></td>';
    }
  }

  /* ------------------------------------------------------- the list page */
  LAB.page('/all', async function (host, params, query) {
    LAB.setTitle('Certificates', 'All reports issued by this lab');
    savedColumns();

    var f = {
      status: query.get('status') || 'all',
      type: (query.get('type') || '').split(',').filter(Boolean),
      q: query.get('q') || '',
      numbers: query.get('numbers') || '',
      customer: query.get('customer') || '',
      issued_from: query.get('issued_from') || '',
      issued_to: query.get('issued_to') || '',
      report_format: query.get('report_format') || '',
      color: query.get('color') || '',
      clarity: query.get('clarity') || '',
      document_number: query.get('document_number') || '',
      page: Number(query.get('page') || 1)
    };
    var selected = new Set();

    function syncUrl() {
      var out = {};
      Object.keys(f).forEach(function (k) {
        if (k === 'page' && f.page === 1) return;
        if (k === 'status' && f.status === 'all') return;
        out[k] = f[k];
      });
      /* Keep the filters in the dashboard's hash, so a refresh restores them. */
      history.replaceState({}, '', location.pathname + '#certs' + LAB.qs(out));
    }

    function shell() {
      return ''
        + '<div class="tabs"><button aria-selected="true">All certificates</button>'
        + '<button data-verify>Verify</button></div>'

        + '<div class="page-head"><h2>Certificates</h2><span class="count" id="certCount">…</span>'
        + '<span class="spacer"></span><div class="page-actions">'
        + '<button class="btn-mini" data-cols>Columns</button>'
        + '<button class="btn-mini" data-more>More filters</button>'
        + '<button class="btn-mini gold" data-new>+ New certificate</button>'
        + '</div></div>'

        + '<div class="filters">'
        + '<input class="f-input grow" id="fq" aria-label="Search certificates" placeholder="Search id, customer, phone, description, colour, comments" value="' + esc(f.q) + '">'
        + '<input class="f-input" id="fnum" aria-label="Filter by certificate number" placeholder="Numbers e.g. 12,20-30,>5" value="' + esc(f.numbers) + '" style="min-width:200px">'
        + '<div class="chips" id="statusChips">'
        + ['all', 'finished', 'not_finished'].map(function (s) {
          return '<button class="chip sm" data-status="' + s + '" aria-selected="' + (f.status === s) + '">'
            + (s === 'all' ? 'All' : s === 'finished' ? 'Finished' : 'Not finished') + '</button>';
        }).join('')
        + '</div>'
        + '<div class="chips" id="typeChips">'
        + TYPES.map(function (t) {
          return '<button class="chip sm" data-type="' + t + '" aria-selected="' + (f.type.indexOf(t) > -1) + '">'
            + esc(LAB.TYPE_LABEL[t]) + '</button>';
        }).join('')
        + '</div>'
        + '</div>'

        + '<div class="more-filters" id="moreFilters">'
        + '<label class="f-label" style="width:100%;margin:0">Issued between</label>'
        + '<input class="f-input" type="date" id="ffrom" aria-label="Issued from" value="' + esc(f.issued_from) + '">'
        + '<input class="f-input" type="date" id="fto" aria-label="Issued to" value="' + esc(f.issued_to) + '">'
        + '<input class="f-input" id="ffmt" aria-label="Report format" placeholder="Report format" value="' + esc(f.report_format) + '">'
        + '<input class="f-input" id="fcolor" aria-label="Colour" placeholder="Colour" value="' + esc(f.color) + '">'
        + '<input class="f-input" id="fclarity" aria-label="Clarity" placeholder="Clarity" value="' + esc(f.clarity) + '">'
        + '<input class="f-input" id="fdoc" aria-label="Document number" placeholder="Document number" value="' + esc(f.document_number) + '">'
        + '<button class="btn-mini" data-clear>Clear filters</button>'
        + '</div>'

        + '<div id="bulkBar"></div>'
        + '<div class="card" style="padding-top:14px"><div id="certTable">' + LAB.loading() + '</div></div>';
    }

    host.innerHTML = shell();
    if (f.issued_from || f.issued_to || f.report_format || f.color || f.clarity || f.document_number) {
      host.querySelector('#moreFilters').classList.add('open');
    }

    var timer;
    function debounce(fn) { clearTimeout(timer); timer = setTimeout(fn, 280); }

    function wire() {
      host.querySelector('[data-verify]').onclick = function () { LAB.navigate('/verify'); };
      host.querySelector('[data-new]').onclick = newCertificate;
      host.querySelector('[data-more]').onclick = function () {
        host.querySelector('#moreFilters').classList.toggle('open');
      };
      host.querySelector('[data-cols]').onclick = columnsModal;
      host.querySelector('[data-clear]').onclick = function () {
        f = { status: 'all', type: [], q: '', numbers: '', customer: '', issued_from: '', issued_to: '',
          report_format: '', color: '', clarity: '', document_number: '', page: 1 };
        host.innerHTML = shell(); wire(); load();
      };

      host.querySelector('#fq').oninput = function () { f.q = this.value; f.page = 1; debounce(load); };
      host.querySelector('#fnum').oninput = function () { f.numbers = this.value; f.page = 1; debounce(load); };
      ['ffrom:issued_from', 'fto:issued_to', 'ffmt:report_format', 'fcolor:color',
        'fclarity:clarity', 'fdoc:document_number'].forEach(function (pair) {
        var bits = pair.split(':');
        var input = host.querySelector('#' + bits[0]);
        input.oninput = function () { f[bits[1]] = this.value; f.page = 1; debounce(load); };
      });

      host.querySelectorAll('#statusChips .chip').forEach(function (b) {
        b.onclick = function () {
          f.status = b.getAttribute('data-status'); f.page = 1;
          host.querySelectorAll('#statusChips .chip').forEach(function (x) {
            x.setAttribute('aria-selected', String(x === b));
          });
          load();
        };
      });
      host.querySelectorAll('#typeChips .chip').forEach(function (b) {
        b.onclick = function () {
          var t = b.getAttribute('data-type');
          var i = f.type.indexOf(t);
          if (i > -1) f.type.splice(i, 1); else f.type.push(t);
          b.setAttribute('aria-selected', String(i === -1));
          f.page = 1;
          load();
        };
      });
    }

    function bulkBar() {
      var box = host.querySelector('#bulkBar');
      if (!selected.size) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="bulk-bar">' + selected.size + ' selected<span class="spacer"></span>'
        + '<button class="btn-mini" data-bulk="print">Print</button>'
        + '<button class="btn-mini" data-bulk="download_zip">Download PDF</button>'
        + (LAB.state.me.role === 'admin' ? '<button class="btn-mini danger" data-bulk="delete">Delete</button>' : '')
        + '</div>';
      box.querySelectorAll('[data-bulk]').forEach(function (b) {
        b.onclick = async function () {
          var action = b.getAttribute('data-bulk');
          var ids = Array.from(selected);
          if (action === 'delete') {
            var ok = await LAB.confirm('Delete certificates?',
              ids.length + ' certificate(s) will be removed from lists and public pages.', 'Delete', true);
            if (!ok) return;
            try {
              await SJ.api('/api/certificates/bulk', { ids: ids, action: action });
              SJ.toast('Deleted ' + ids.length + ' certificate(s).', 'success');
              selected.clear();
              load();
            } catch (err) { SJ.toast(err.message, 'error'); }
            return;
          }
          var res = await fetch('/api/certificates/bulk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: ids, action: action })
          });
          if (!res.ok) { SJ.toast('Could not build the PDF.', 'error'); return; }
          var url = URL.createObjectURL(await res.blob());
          window.open(url, '_blank');
        };
      });
    }

    async function load() {
      syncUrl();
      var box = host.querySelector('#certTable');
      var params2 = {
        status: f.status, type: f.type, q: f.q, numbers: f.numbers, customer: f.customer,
        issued_from: f.issued_from, issued_to: f.issued_to, report_format: f.report_format,
        color: f.color, clarity: f.clarity, document_number: f.document_number,
        page: f.page, page_size: 50
      };
      var data;
      try {
        data = await SJ.api('/api/certificates' + LAB.qs(params2));
      } catch (err) {
        box.innerHTML = LAB.empty('Could not load certificates', err.message);
        host.querySelector('#certCount').textContent = '';
        return;
      }

      host.querySelector('#certCount').textContent = data.total + ' found';
      if (!data.items.length) {
        box.innerHTML = LAB.empty('No certificates match', 'Try clearing a filter or searching for something else.');
        bulkBar();
        return;
      }

      var cols = COLUMNS.filter(function (c) { return c.on; });
      var head = '<th style="width:34px"><input type="checkbox" data-all aria-label="Select all rows"></th>'
        + cols.map(function (c) { return '<th>' + esc(c.label) + '</th>'; }).join('')
        + '<th class="actions">Actions</th>';

      var body = data.items.map(function (c) {
        return '<tr data-id="' + c.id + '">'
          + '<td><input type="checkbox" aria-label="Select certificate" data-pick="' + c.id + '"' + (selected.has(c.id) ? ' checked' : '') + '></td>'
          + cols.map(function (col) { return cell(c, col.key); }).join('')
          + '<td class="actions">'
          + (c.status === 'finished'
            ? '<a class="linkish" href="/cert/' + esc(c.cert_no) + '" target="_blank" rel="noopener">View</a> · ' : '')
          + '<a class="linkish" data-link href="/finish/' + c.id + '">Edit</a></td></tr>';
      }).join('');

      var pages = Math.max(1, Math.ceil(data.total / data.page_size));
      box.innerHTML = '<div class="table-scroll"><table class="table"><thead><tr>' + head + '</tr></thead>'
        + '<tbody>' + body + '</tbody></table></div>'
        + '<div class="pager"><span>Page ' + data.page + ' of ' + pages + ' · ' + data.total + ' certificates</span>'
        + '<span class="btns"><button class="btn-mini" data-prev' + (data.page <= 1 ? ' disabled' : '') + '>Previous</button>'
        + '<button class="btn-mini" data-next' + (data.page >= pages ? ' disabled' : '') + '>Next</button></span></div>';

      box.querySelector('[data-prev]').onclick = function () { f.page -= 1; load(); window.scrollTo(0, 0); };
      box.querySelector('[data-next]').onclick = function () { f.page += 1; load(); window.scrollTo(0, 0); };
      box.querySelector('[data-all]').onchange = function () {
        data.items.forEach(function (c) { if (this.checked) selected.add(c.id); else selected.delete(c.id); }, this);
        box.querySelectorAll('[data-pick]').forEach(function (cb) { cb.checked = this.checked; }, this);
        bulkBar();
      };
      box.querySelectorAll('[data-pick]').forEach(function (cb) {
        cb.onchange = function () {
          var id = Number(cb.getAttribute('data-pick'));
          if (cb.checked) selected.add(id); else selected.delete(id);
          bulkBar();
        };
      });
      bulkBar();
    }

    function columnsModal() {
      LAB.modal({
        title: 'Columns',
        body: '<div style="display:grid;gap:10px">' + COLUMNS.map(function (c) {
          return '<label style="display:flex;gap:10px;align-items:center;font-size:14px">'
            + '<input type="checkbox" data-col="' + c.key + '"' + (c.on ? ' checked' : '')
            + (c.always ? ' disabled' : '') + '>' + esc(c.label) + '</label>';
        }).join('') + '</div>',
        foot: '<button class="btn-mini gold" data-done>Done</button>',
        onOpen: function (m) {
          m.querySelectorAll('[data-col]').forEach(function (cb) {
            cb.onchange = function () {
              COLUMNS.forEach(function (c) { if (c.key === cb.getAttribute('data-col')) c.on = cb.checked; });
              storeColumns();
            };
          });
          m.querySelector('[data-done]').onclick = function () { LAB.closeModal(); load(); };
        }
      });
    }

    wire();
    await load();
    if (query.get('new') === '1') newCertificate();
  });

  /* ------------------------------------------------- + New certificate */
  async function newCertificate() {
    LAB.modal({
      title: 'New certificate',
      sub: 'Creates a standalone certificate, with no reception document.',
      body: '<div class="form-grid">'
        + '<div class="full"><label class="f-label">Customer</label>'
        + '<input class="f-input" id="ncCust" aria-label="Customer" placeholder="Search name or phone" autocomplete="off">'
        + '<div class="cust-list" id="ncList" hidden></div>'
        + '<p class="f-hint" id="ncPicked">No customer chosen yet.</p></div>'
        + '<div><label class="f-label">Report type</label>'
        + '<select class="f-select" id="ncType">'
        + '<option value="JD">Jewellery (JD)</option><option value="GS">Gemstone (GS)</option>'
        + '<option value="LD">Loose Diamond (LD)</option><option value="RD">Rudraksh (RD)</option></select></div>'
        + '<div><label class="f-label">Weight (g)</label><input class="f-input" id="ncWeight" inputmode="decimal"></div>'
        + '<div class="full"><label class="f-label">Item description</label>'
        + '<input class="f-input" id="ncDesc" placeholder="e.g. Necklace"></div>'
        + '</div>',
      foot: '<button class="btn-mini" data-close>Cancel</button>'
        + '<button class="btn-mini gold" id="ncSave" disabled>Create certificate</button>',
      onOpen: function (m) {
        var picked = null;
        var input = m.querySelector('#ncCust');
        var list = m.querySelector('#ncList');
        var save = m.querySelector('#ncSave');
        var timer;

        input.oninput = function () {
          clearTimeout(timer);
          var q = input.value.trim();
          if (!q) { list.hidden = true; return; }
          timer = setTimeout(async function () {
            var res = await SJ.api('/api/customers/lookup?q=' + encodeURIComponent(q));
            list.hidden = false;
            list.innerHTML = res.items.length
              ? res.items.map(function (c) {
                return '<button type="button" data-id="' + c.id + '" data-name="' + esc(c.name) + '">'
                  + '<span class="ava">' + esc(LAB.initials(c.name)) + '</span><span>'
                  + '<strong>' + esc(c.name) + '</strong><small>' + esc(c.phone) + '</small></span></button>';
              }).join('')
              : '<div class="empty">No customer found. Add one from Customers first.</div>';
            list.querySelectorAll('button').forEach(function (b) {
              b.onclick = function () {
                picked = { id: Number(b.getAttribute('data-id')), name: b.getAttribute('data-name') };
                m.querySelector('#ncPicked').textContent = 'Chosen: ' + picked.name;
                list.hidden = true;
                input.value = picked.name;
                save.disabled = false;
              };
            });
          }, 220);
        };

        save.onclick = async function () {
          if (!picked) return;
          save.disabled = true;
          try {
            var res = await SJ.api('/api/certificates', {
              customer_id: picked.id,
              report_type: m.querySelector('#ncType').value,
              weight_g: m.querySelector('#ncWeight').value,
              description: m.querySelector('#ncDesc').value
            });
            LAB.closeModal();
            SJ.toast('Certificate ' + res.cert_no + ' created.', 'success');
            LAB.navigate('/finish/' + res.id);
          } catch (err) {
            save.disabled = false;
            SJ.toast(err.message, 'error');
          }
        };
      }
    });
  }

  /* --------------------------------------------------------- Verify tab */
  LAB.page('/verify', async function (host) {
    LAB.setTitle('Verify', 'Check any certificate number, long code or alpax code');
    host.innerHTML =
      '<div class="tabs"><button data-all>All certificates</button><button aria-selected="true">Verify</button></div>'
      + '<div class="card verify-wrap">'
      + '<div class="card-head"><h3>Verify a certificate</h3></div>'
      + '<form id="vForm" style="display:flex;gap:8px">'
      + '<input class="f-input" id="vCode" aria-label="Certificate code" placeholder="80J003262612, IGI2V…ART or FAJQF" autocomplete="off" required>'
      + '<button class="btn-mini gold" type="submit">Verify</button></form>'
      + '<div class="verify-result" id="vResult"></div>'
      + '</div>';

    host.querySelector('[data-all]').onclick = function () { LAB.navigate('/all'); };
    host.querySelector('#vForm').onsubmit = async function (e) {
      e.preventDefault();
      var box = host.querySelector('#vResult');
      var code = host.querySelector('#vCode').value.trim();
      box.innerHTML = LAB.loading('Checking…');
      try {
        var r = await SJ.api('/api/public/verify?code=' + encodeURIComponent(code));
        box.innerHTML = '<div class="hit">'
          + (r.photo_url ? '<img src="' + esc(r.photo_url) + '" alt="">' : '')
          + '<div><span class="pill pill-green"><i class="dot"></i>Genuine certificate</span>'
          + '<h3 style="margin:10px 0 6px;font-family:var(--font-display);font-size:20px">' + esc(r.description || '') + '</h3>'
          + '<dl class="notes-list">'
          + '<dt>Report no</dt><dd class="mono-code">' + esc(r.cert_no) + '</dd>'
          + '<dt>Shape &amp; cut</dt><dd>' + esc(r.shape_cut || '—') + '</dd>'
          + '<dt>Total est. wt.</dt><dd>' + esc(r.total_est_weight) + '</dd>'
          + '<dt>Colour</dt><dd>' + esc(r.color || '—') + '</dd>'
          + '<dt>Clarity</dt><dd>' + esc(r.clarity || '—') + '</dd>'
          + '<dt>Issued</dt><dd>' + esc(r.issued_on || '—') + '</dd>'
          + '</dl>'
          + '<p style="margin-top:12px"><a class="btn-mini" href="/cert/' + esc(r.cert_no) + '" target="_blank" rel="noopener">Open public page</a></p>'
          + '</div></div>';
      } catch (err) {
        box.innerHTML = '<div class="warn-box" style="background:var(--danger-soft);border-color:var(--danger);color:var(--danger)">'
          + 'No certificate matches <strong>' + esc(code) + '</strong>.</div>';
      }
    };
  });

  LAB.newCertificate = newCertificate;
})();
