/* Photo inbox, Scan, Diamond weight estimator, Reports and Billing (§10). */
(function () {
  'use strict';
  var esc = LAB.esc;

  /* ----------------------------------------------------------- /photos */
  LAB.page('/photos', async function (host) {
    LAB.setTitle('Upload photos', 'Photos waiting to be attached to a certificate');
    host.innerHTML =
      '<div class="page-head"><h2>Photo inbox</h2><span class="count" id="phCount">…</span></div>'
      + '<div class="dropzone" id="drop">'
      + '<strong>Drop photos here</strong><p style="margin:6px 0 12px">or</p>'
      + '<button class="btn-mini gold" id="phPick">Choose files</button>'
      + '<p class="f-hint" style="margin-top:10px">A file named after a certificate number attaches itself automatically.</p>'
      + '<input type="file" id="phFiles" accept="image/*" multiple hidden></div>'
      + '<div class="card"><div id="phGrid">' + LAB.loading() + '</div></div>';

    var grid = host.querySelector('#phGrid');

    async function load() {
      var res = await SJ.api('/api/photos/inbox');
      host.querySelector('#phCount').textContent = res.total + ' unassigned';
      grid.innerHTML = res.items.length
        ? '<div class="inbox-grid">' + res.items.map(function (p) {
          return '<div class="inbox-item"><img src="' + esc(p.thumb || p.url) + '" alt="">'
            + '<div class="cap"><span>' + esc((p.original_name || '').slice(0, 18) || ('#' + p.id)) + '</span>'
            + '<button class="linkish" data-del="' + p.id + '">Delete</button></div></div>';
        }).join('') + '</div>'
        : LAB.empty('The inbox is empty', 'Drop photos above to stage them for certificates.');
      grid.querySelectorAll('[data-del]').forEach(function (b) {
        b.onclick = async function () {
          await SJ.api('/api/photos/' + b.getAttribute('data-del'), null, 'DELETE');
          LAB.refreshCounts();
          load();
        };
      });
    }

    async function upload(files) {
      if (!files || !files.length) return;
      var form = new FormData();
      Array.from(files).forEach(function (f) { form.append('photos', f); });
      grid.innerHTML = LAB.loading('Uploading ' + files.length + ' photo(s)…');
      try {
        var res = await fetch('/api/photos/inbox', { method: 'POST', body: form });
        var out = await res.json();
        if (!res.ok) throw new Error(out.error || 'Upload failed');
        SJ.toast(out.total + ' photo(s) uploaded.', 'success');
      } catch (err) { SJ.toast(err.message, 'error'); }
      LAB.refreshCounts();
      load();
    }

    var input = host.querySelector('#phFiles');
    host.querySelector('#phPick').onclick = function () { input.click(); };
    input.onchange = function () { upload(input.files); input.value = ''; };

    var drop = host.querySelector('#drop');
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) { upload(e.dataTransfer.files); });

    await load();
  });

  /* ------------------------------------------------------------- /scan */
  LAB.page('/scan', async function (host) {
    LAB.setTitle('Scan', 'Jump to a certificate or document from its code');
    host.innerHTML = '<div class="card verify-wrap">'
      + '<div class="card-head"><h3>Scan or type a code</h3></div>'
      + '<form id="scForm" style="display:flex;gap:8px">'
      + '<input class="f-input" id="scCode" aria-label="Scanned code" placeholder="Certificate no, long code, alpax or document number" autofocus>'
      + '<button class="btn-mini gold" type="submit">Go</button></form>'
      + '<p class="f-hint">A barcode scanner types the code and presses Enter — this box is ready for it.</p></div>';

    host.querySelector('#scForm').onsubmit = async function (e) {
      e.preventDefault();
      var code = host.querySelector('#scCode').value.trim();
      if (!code) return;
      try {
        var hit = await SJ.api('/api/scan/' + encodeURIComponent(code));
        if (hit.kind === 'certificate') LAB.navigate('/finish/' + hit.id);
        else { LAB.navigate('/receipts'); SJ.toast('Document #' + hit.number + ' found — open it from the list.', 'info'); }
      } catch (err) {
        SJ.toast(err.message || 'Nothing matches that code', 'error');
        host.querySelector('#scCode').select();
      }
    };
  });

  /* ------------------------------------------------------------ /tools */
  LAB.page('/tools', async function (host) {
    LAB.setTitle('Diamond weight estimator', 'Estimate carats from millimetre measurements');
    var SHAPES = ['round', 'oval', 'pear', 'marquise', 'heart', 'emerald', 'princess',
      'radiant', 'cushion', 'asscher', 'baguette', 'trilliant'];

    host.innerHTML = '<div class="card verify-wrap">'
      + '<div class="card-head"><h3>Estimate</h3></div>'
      + '<div class="form-grid">'
      + '<div><label class="f-label">Shape</label><select class="f-select" id="dwShape">'
      + SHAPES.map(function (s) { return '<option value="' + s + '">' + s.charAt(0).toUpperCase() + s.slice(1) + '</option>'; }).join('')
      + '</select></div>'
      + '<div><label class="f-label">Length (mm)</label><input class="f-input" id="dwL" inputmode="decimal"></div>'
      + '<div><label class="f-label">Width (mm)</label><input class="f-input" id="dwW" inputmode="decimal"></div>'
      + '<div><label class="f-label">Depth (mm)</label><input class="f-input" id="dwD" inputmode="decimal"></div>'
      + '</div>'
      + '<p class="f-hint">For a round stone, leave width empty to use the length as the diameter.</p>'
      + '<button class="btn-mini gold" id="dwGo" style="margin-top:12px">Estimate</button>'
      + '<div id="dwOut" style="margin-top:16px"></div></div>';

    host.querySelector('#dwGo').onclick = async function () {
      try {
        var r = await SJ.api('/api/tools/diamond-weight', {
          shape: host.querySelector('#dwShape').value,
          length_mm: host.querySelector('#dwL').value,
          width_mm: host.querySelector('#dwW').value,
          depth_mm: host.querySelector('#dwD').value
        });
        host.querySelector('#dwOut').innerHTML = '<div class="finish-result" style="margin:0">'
          + '<h3>' + esc(r.carats_display) + '</h3>'
          + '<p class="short">' + esc(r.shape) + ' · ' + r.length_mm + ' × ' + r.width_mm + ' × ' + r.depth_mm
          + ' mm · factor ' + r.factor + '</p></div>';
      } catch (err) { SJ.toast(err.message, 'error'); }
    };
  });

  /* ---------------------------------------------------------- /reports */
  LAB.page('/reports', async function (host) {
    LAB.setTitle('Reports', 'Certificate counts and weights over a period');
    host.innerHTML = '<div class="card">'
      + '<div class="filters" style="margin:0 0 16px">'
      + '<div><label class="f-label">From</label><input class="f-input" type="date" id="rpFrom"></div>'
      + '<div><label class="f-label">To</label><input class="f-input" type="date" id="rpTo"></div>'
      + '<div><label class="f-label">Group by</label><select class="f-select" id="rpGroup">'
      + '<option value="day">Day</option><option value="customer">Customer</option>'
      + '<option value="type">Report type</option><option value="user">User</option></select></div>'
      + '<div style="align-self:flex-end;display:flex;gap:8px">'
      + '<button class="btn-mini gold" id="rpGo">Run</button>'
      + '<a class="btn-mini" id="rpCsv" href="#">Download CSV</a></div>'
      + '</div><div id="rpOut">' + LAB.loading() + '</div></div>';

    function params() {
      return LAB.qs({
        from: host.querySelector('#rpFrom').value,
        to: host.querySelector('#rpTo').value,
        group_by: host.querySelector('#rpGroup').value
      });
    }

    async function run() {
      var out = host.querySelector('#rpOut');
      out.innerHTML = LAB.loading();
      var data = await SJ.api('/api/reports/certificates' + params());
      var key = Object.keys(data.items[0] || { key: '' })[0];
      host.querySelector('#rpCsv').href = '/api/reports/certificates' + params().replace('?', '?format=csv&');
      out.innerHTML = data.items.length
        ? '<div class="table-scroll"><table class="table"><thead><tr><th>'
          + esc(key.charAt(0).toUpperCase() + key.slice(1)) + '</th><th>Certificates</th><th>Total weight (g)</th>'
          + '</tr></thead><tbody>'
          + data.items.map(function (r) {
            return '<tr><td>' + esc(String(r[key])) + '</td><td class="mono">' + r.certificates
              + '</td><td class="mono">' + r.total_weight_g + '</td></tr>';
          }).join('')
          + '</tbody><tfoot><tr><td><strong>Total</strong></td><td class="mono"><strong>'
          + data.totals.certificates + '</strong></td><td class="mono"><strong>'
          + data.totals.total_weight_g + '</strong></td></tr></tfoot></table></div>'
        : LAB.empty('Nothing in this period', 'Widen the date range and run it again.');
    }

    host.querySelector('#rpGo').onclick = run;
    await run();
  });

  /* ---------------------------------------------------------- /billing */
  LAB.page('/billing', async function (host) {
    LAB.setTitle('Billing', 'Invoices generated from reception documents');
    host.innerHTML =
      '<div class="page-head"><h2>Invoices</h2><span class="count" id="blCount">…</span>'
      + '<span class="spacer"></span><div class="page-actions">'
      + '<button class="btn-mini" id="blPrices">Price list</button>'
      + '<button class="btn-mini gold" id="blNew">New invoice</button></div></div>'
      + '<div class="card"><div id="blTable">' + LAB.loading() + '</div></div>';

    async function load() {
      var data = await SJ.api('/api/invoices');
      host.querySelector('#blCount').textContent = data.total + ' invoice' + (data.total === 1 ? '' : 's');
      host.querySelector('#blTable').innerHTML = data.items.length
        ? '<div class="table-scroll"><table class="table"><thead><tr><th>Number</th><th>Date</th>'
          + '<th>Customer</th><th>Total</th><th>Status</th><th class="actions">Actions</th></tr></thead><tbody>'
          + data.items.map(function (i) {
            return '<tr><td class="mono-code">' + esc(i.number) + '</td>'
              + '<td class="mono">' + esc(i.date_display) + '</td>'
              + '<td>' + esc(i.customer_name) + '</td>'
              + '<td class="mono">Rs. ' + LAB.money(i.total) + '</td>'
              + '<td><span class="pill ' + (i.status === 'paid' ? 'pill-green' : 'pill-gold') + '">'
              + esc(i.status) + '</span></td>'
              + '<td class="actions"><a class="linkish" href="/api/invoices/' + i.id
              + '/pdf" target="_blank" rel="noopener">PDF</a></td></tr>';
          }).join('') + '</tbody></table></div>'
        : LAB.empty('No invoices yet', 'Create one from a reception document.');
    }

    host.querySelector('#blNew').onclick = function () {
      LAB.modal({
        title: 'New invoice',
        body: '<label class="f-label">Document number</label>'
          + '<input class="f-input" id="ivDoc" placeholder="e.g. 1000115" inputmode="numeric">'
          + '<p class="f-hint">One line per certificate on that document, priced from the price list.</p>',
        foot: '<button class="btn-mini" data-close>Cancel</button>'
          + '<button class="btn-mini gold" id="ivGo">Create</button>',
        onOpen: function (m) {
          m.querySelector('#ivGo').onclick = async function () {
            this.disabled = true;
            try {
              var num = m.querySelector('#ivDoc').value.trim();
              var docs = await SJ.api('/api/documents?status=all&q=' + encodeURIComponent(num));
              var doc = docs.items.filter(function (d) { return String(d.number) === num; })[0];
              if (!doc) throw new Error('No document with that number');
              var res = await SJ.api('/api/invoices', { document_id: doc.id });
              LAB.closeModal();
              SJ.toast('Invoice ' + res.invoice.number + ' created.', 'success');
              load();
            } catch (err) { this.disabled = false; SJ.toast(err.message, 'error'); }
          };
        }
      });
    };

    host.querySelector('#blPrices').onclick = async function () {
      var list = await SJ.api('/api/price-list');
      LAB.modal({
        title: 'Price per certificate',
        body: '<div class="form-grid">' + list.items.map(function (p) {
          return '<div><label class="f-label">' + esc(LAB.TYPE_LABEL[p.report_type] || p.report_type)
            + '</label><input class="f-input" data-rt="' + p.report_type + '" value="' + esc(p.price) + '"></div>';
        }).join('') + '</div>',
        foot: '<button class="btn-mini" data-close>Close</button>'
          + (LAB.state.me.role === 'admin' ? '<button class="btn-mini gold" id="plSave">Save</button>' : ''),
        onOpen: function (m) {
          var save = m.querySelector('#plSave');
          if (!save) return;
          save.onclick = async function () {
            var items = Array.from(m.querySelectorAll('[data-rt]')).map(function (i) {
              return { report_type: i.getAttribute('data-rt'), price: i.value };
            });
            try {
              await SJ.api('/api/price-list', { items: items }, 'PUT');
              LAB.closeModal();
              SJ.toast('Price list saved.', 'success');
            } catch (err) { SJ.toast(err.message, 'error'); }
          };
        }
      });
    };

    await load();
  });
})();
