/* Reception (§6.4, §6.5): the document list, the New Document modal with its
   customer picker and line grid, the View sheet, Edit, Close and the PDFs. */
(function () {
  'use strict';
  var esc = LAB.esc;
  var TYPES = ['JD', 'GS', 'LD', 'RD'];
  var lookups = null;

  async function itemSuggestions() {
    if (lookups) return lookups;
    try {
      var res = await SJ.api('/api/admin/lookups');
      lookups = {
        item: (res.kinds.item_description || []).map(function (r) { return r.value; }),
        metal: (res.kinds.metal || []).map(function (r) { return r.value; }),
        item_type: (res.kinds.item_type || []).map(function (r) { return r.value; })
      };
    } catch (err) {
      /* staff accounts cannot read the admin lists — fall back to the known defaults */
      lookups = {
        item: ['Ring', 'Nosepin', 'One Pair of Earrings', 'One Pair of Bangles', 'Two Pair of Bangles',
          'Bracelet', 'Pendant', 'Pendant with Chain', 'Necklace', 'Necklace with Pendant', 'Mangalsutra',
          'Mangalsutra with Chain', 'Vaddanam', 'Attachments', 'Loose Diamond', 'Natural Rough Diamond'],
        metal: ['Yellow Gold', 'White Gold', 'Rose Gold', 'Gold', 'Platinum', 'Silver', 'Two Tone Gold'],
        item_type: ['Jewellery', 'Natural Diamond', 'Lab Grown Diamond', 'Gemstone', 'Rudraksh']
      };
    }
    return lookups;
  }

  /* --------------------------------------------------------- line editor */
  function lineRow(line) {
    line = line || {};
    return '<div class="item-row lab-line" data-line-id="' + (line.id || '') + '">'
      + '<select class="f-input" data-k="report_type" aria-label="Report type">'
      + TYPES.map(function (t) {
        return '<option value="' + t + '"' + ((line.report_type || 'JD') === t ? ' selected' : '') + '>' + t + '</option>';
      }).join('') + '</select>'
      + '<input class="f-input" data-k="description" aria-label="Item description" data-combo="item" placeholder="Description" value="' + esc(line.description || '') + '">'
      + '<input class="f-input" data-k="weight_g" aria-label="Weight in grams" inputmode="decimal" placeholder="Weight" value="' + esc(LAB.num(line.weight_g)) + '">'
      + '<input class="f-input" data-k="ct_wt" aria-label="Carat weight" inputmode="decimal" placeholder="Ct wt" value="' + esc(LAB.num(line.ct_wt)) + '">'
      + '<input class="f-input" data-k="pcs" aria-label="Pieces" inputmode="numeric" placeholder="Pcs" value="' + esc(line.pcs != null ? line.pcs : '') + '">'
      + '<input class="f-input" data-k="metal" aria-label="Metal" data-combo="metal" placeholder="Metal" value="' + esc(line.metal || '') + '">'
      + '<input class="f-input" data-k="style" aria-label="Style number" placeholder="Style" value="' + esc(line.style || '') + '">'
      + '<button class="del" type="button" aria-label="Remove line">'
      + '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button>'
      + '</div>';
  }

  function readLines(root) {
    return Array.from(root.querySelectorAll('.lab-line')).map(function (row) {
      var out = {};
      row.querySelectorAll('[data-k]').forEach(function (f) { out[f.getAttribute('data-k')] = f.value.trim(); });
      var id = row.getAttribute('data-line-id');
      if (id) out.id = Number(id);
      return out;
    }).filter(function (l) { return l.description; });
  }

  async function wireLines(root) {
    var lk = await itemSuggestions();
    root.querySelectorAll('[data-combo]').forEach(function (input) {
      if (input.dataset.wired) return;
      input.dataset.wired = '1';
      LAB.combo(input, lk[input.getAttribute('data-combo')] || []);
    });
    root.querySelectorAll('.lab-line .del').forEach(function (b) {
      b.onclick = function () {
        var rows = root.querySelectorAll('.lab-line');
        if (rows.length === 1) { b.closest('.lab-line').querySelectorAll('[data-k]').forEach(function (f) { f.value = ''; }); return; }
        b.closest('.lab-line').remove();
      };
    });
  }

  var LINE_HEADER = '<div class="item-cols-label lab-line-head">'
    + '<span>Report</span><span>Description</span><span>Weight</span><span>Ct wt</span>'
    + '<span>Pcs</span><span>Metal</span><span>Style</span><span></span></div>';

  /* ----------------------------------------------------- New / Edit modal */
  function documentModal(existing, onSaved) {
    var isEdit = !!existing;
    var doc = existing ? existing.document : null;
    var picked = doc ? { id: doc.customer_id, name: doc.customer_name, phone: doc.customer_phone } : null;

    LAB.modal({
      title: isEdit ? 'Edit document #' + doc.number : 'New document',
      size: 'extra-wide',
      body: '<div class="form-grid">'
        + '<div class="cust-picker full" id="dpPicker">'
        + '<label class="f-label">Phone</label>'
        + '<div style="display:flex;gap:8px">'
        + '<input class="f-input" id="dpPhone" aria-label="Customer name or phone" placeholder="Name or phone" autocomplete="off" value="'
        + esc(picked ? picked.phone || '' : '') + '"' + (isEdit ? ' disabled' : '') + '>'
        + '<button class="btn-mini" id="dpPlus" type="button" title="Add customer">+</button></div>'
        + '<div class="cust-list" id="dpList" hidden></div>'
        + '<p class="f-hint" id="dpPicked">' + (picked ? 'Customer: ' + esc(picked.name) : 'Choose a customer to continue.') + '</p>'
        + '</div>'

        + '<div><label class="f-label">Customer name</label>'
        + '<input class="f-input" id="dpName" value="' + esc(doc ? (doc.customer_name_snapshot || '') : '') + '"></div>'
        + '<div><label class="f-label">Contact person</label>'
        + '<input class="f-input" id="dpContact" value="' + esc(doc ? (doc.contact_person || '') : '') + '"></div>'
        + '<div><label class="f-label">Submitted by</label>'
        + '<input class="f-input" id="dpSubmitted" value="' + esc(doc ? (doc.submitted_by || '') : '') + '"></div>'
        + '<div><label class="f-label">Reception detail</label>'
        + '<input class="f-input" id="dpDetail" value="' + esc(doc ? (doc.reception_detail || '') : 'Reception') + '"></div>'
        + '<div><label class="f-label">Item type</label>'
        + '<input class="f-input" id="dpItemType" data-combo="item_type" value="' + esc(doc ? (doc.item_type || '') : '') + '"></div>'
        + '<div><label class="f-label">Delivery date</label>'
        + '<input class="f-input" type="date" id="dpDelivery" value="'
        + esc(doc && doc.delivery_date ? String(doc.delivery_date).slice(0, 10) : LAB.todayIso()) + '"></div>'
        + '<div class="full"><label class="f-label">Grading request / comments</label>'
        + '<textarea class="f-area" id="dpComments">' + esc(doc ? (doc.comments || '') : '') + '</textarea></div>'
        + '</div>'

        + '<div class="items-head"><h4>Items</h4>'
        + '<span class="f-hint">A certificate is started for every line with a description.</span></div>'
        + LINE_HEADER
        + '<div id="dpLines">'
        + (isEdit && existing.lines.length ? existing.lines.map(lineRow).join('') : lineRow())
        + '</div>'
        + '<button class="add-item" type="button" id="dpAdd">'
        + '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add line</button>',

      foot: '<button class="btn-mini" data-close>Cancel</button>'
        + '<button class="btn-mini gold" id="dpSave"' + (picked ? '' : ' disabled') + '>'
        + (isEdit ? 'Save changes' : 'Save document') + '</button>',

      onOpen: async function (m) {
        var phone = m.querySelector('#dpPhone');
        var list = m.querySelector('#dpList');
        var save = m.querySelector('#dpSave');
        var plus = m.querySelector('#dpPlus');
        var timer;

        await wireLines(m);
        LAB.combo(m.querySelector('#dpItemType'), (await itemSuggestions()).item_type);

        function choose(c) {
          picked = c;
          m.querySelector('#dpPicked').textContent = 'Customer: ' + c.name + ' (' + c.phone + ')';
          m.querySelector('#dpName').value = c.name || '';
          m.querySelector('#dpContact').value = c.contact_person || '';
          phone.value = c.phone;
          list.hidden = true;
          save.disabled = false;
          plus.textContent = '✎';
          plus.title = 'Edit this customer';
        }

        if (!isEdit) {
          phone.oninput = function () {
            clearTimeout(timer);
            picked = null;
            save.disabled = true;
            plus.textContent = '+';
            var q = phone.value.trim();
            if (!q) { list.hidden = true; return; }
            timer = setTimeout(async function () {
              var res = await SJ.api('/api/customers/lookup?q=' + encodeURIComponent(q));
              list.hidden = false;
              list.innerHTML = res.items.length
                ? res.items.map(function (c) {
                  return '<button type="button" data-c=\'' + esc(JSON.stringify(c)) + '\'>'
                    + '<span class="ava">' + esc(LAB.initials(c.name)) + '</span>'
                    + '<span><strong>' + esc(c.name) + '</strong><small>' + esc(c.phone) + '</small></span></button>';
                }).join('')
                : '<div class="empty">No customer matches. <span class="make">Use + to add one.</span></div>';
              list.querySelectorAll('button').forEach(function (b) {
                b.onclick = function () { choose(JSON.parse(b.getAttribute('data-c'))); };
              });
            }, 220);
          };
        }

        plus.onclick = function () {
          if (picked) {
            LAB.editCustomerModal(picked.id, function () { /* reopened below */ });
            return;
          }
          LAB.newCustomerModal(phone.value.trim(), function (c) {
            documentModal(existing, onSaved);
            setTimeout(function () {
              var m2 = document.getElementById('modal');
              var p2 = m2.querySelector('#dpPhone');
              p2.value = c.phone;
              m2.querySelector('#dpPicked').textContent = 'Customer: ' + c.name + ' (' + c.phone + ')';
              m2.querySelector('#dpName').value = c.name;
              m2.querySelector('#dpContact').value = c.contact_person || '';
              m2.querySelector('#dpSave').disabled = false;
              m2.querySelector('#dpSave').dataset.customer = c.id;
            }, 80);
          });
        };

        m.querySelector('#dpAdd').onclick = async function () {
          m.querySelector('#dpLines').insertAdjacentHTML('beforeend', lineRow());
          await wireLines(m);
        };

        save.onclick = async function () {
          var customerId = picked ? picked.id : Number(save.dataset.customer || 0);
          if (!customerId && !isEdit) { SJ.toast('Choose a customer first.', 'error'); return; }
          var lines = readLines(m);
          if (!lines.length) { SJ.toast('Add at least one line with a description.', 'error'); return; }

          var payload = {
            customer_id: customerId,
            customer_name: m.querySelector('#dpName').value,
            customer_name_snapshot: m.querySelector('#dpName').value,
            contact_person: m.querySelector('#dpContact').value,
            submitted_by: m.querySelector('#dpSubmitted').value,
            reception_detail: m.querySelector('#dpDetail').value,
            item_type: m.querySelector('#dpItemType').value,
            comments: m.querySelector('#dpComments').value,
            delivery_date: m.querySelector('#dpDelivery').value,
            lines: lines
          };

          save.disabled = true;
          try {
            if (isEdit) {
              await SJ.api('/api/documents/' + doc.id, payload, 'PATCH');
              SJ.toast('Document #' + doc.number + ' updated.', 'success');
            } else {
              var res = await SJ.api('/api/documents', payload);
              SJ.toast(res.message, 'success', { title: 'Saved' });
            }
            LAB.closeModal();
            LAB.refreshCounts();
            if (onSaved) onSaved();
          } catch (err) {
            save.disabled = false;
            SJ.toast(err.message, 'error');
          }
        };
      }
    });
  }

  /* ------------------------------------------------------- the View sheet */
  function viewDocument(id, onChanged) {
    LAB.modal({
      title: 'Document',
      size: 'wide',
      body: LAB.loading(),
      onOpen: async function (m) {
        var body = m.querySelector('.modal-body');
        var data;
        try { data = await SJ.api('/api/documents/' + id); } catch (err) {
          body.innerHTML = LAB.empty('Could not load', err.message); return;
        }
        var d = data.document;
        m.querySelector('.modal-head h3').textContent = 'Document #' + d.number;

        body.innerHTML = '<div class="detail-grid">'
          + '<div class="detail-section"><h4>Items</h4>'
          + '<table class="items-table"><thead><tr><th>#</th><th>Item</th><th>Certificate</th>'
          + '<th>Weight</th><th>Ct wt</th><th>Pcs</th></tr></thead><tbody>'
          + data.lines.map(function (l) {
            return '<tr><td class="mono">' + String(l.serial).padStart(2, '0') + '</td>'
              + '<td class="it-name">' + esc(l.description)
              + '<small>' + esc([l.metal, l.style ? 'Style ' + l.style : ''].filter(Boolean).join(' · ')) + '</small></td>'
              + '<td>' + (l.cert_no
                ? '<a class="linkish" data-link href="/finish/' + l.cert_id + '">' + esc(l.cert_no) + '</a>'
                  + '<span class="long-code">' + LAB.statusPill(l.certificate_status) + '</span>'
                : '—') + '</td>'
              + '<td>' + esc(l.weight_g != null ? LAB.num(l.weight_g) + ' g' : '—') + '</td>'
              + '<td>' + esc(l.ct_wt != null ? LAB.num(l.ct_wt) : '—') + '</td>'
              + '<td>' + esc(l.pcs != null ? String(l.pcs) : '—') + '</td></tr>';
          }).join('')
          + '</tbody></table></div>'

          + '<div class="detail-section"><h4>Details</h4>'
          + '<div class="cust-card"><div class="nm">'
          + '<span class="ava">' + esc(LAB.initials(d.customer_name)) + '</span>'
          + '<span><strong>' + esc(d.customer_name_snapshot || d.customer_name) + '</strong>'
          + '<small>' + esc(d.phone_snapshot || d.customer_phone) + '</small></span></div>'
          + '<dl><dt>Contact</dt><dd>' + esc(d.contact_person || '—') + '</dd>'
          + '<dt>Submitted by</dt><dd>' + esc(d.submitted_by || '—') + '</dd>'
          + '<dt>Received</dt><dd>' + esc(d.received_at_display) + '</dd>'
          + '<dt>Reception</dt><dd>' + esc(d.reception_detail || '—') + '</dd>'
          + '<dt>Delivery</dt><dd>' + esc(d.delivery_date_display) + '</dd>'
          + '<dt>Item type</dt><dd>' + esc(d.item_type || '—') + '</dd>'
          + '<dt>Status</dt><dd>' + (d.status === 'active'
            ? '<span class="pill pill-green">Active</span>' : '<span class="pill">Closed</span>') + '</dd>'
          + '</dl></div>'
          + (d.comments ? '<p class="f-hint" style="margin-top:12px"><strong>Comments:</strong> ' + esc(d.comments) + '</p>' : '')
          + '</div></div>'

          + '<div style="display:flex;gap:8px;margin-top:20px;flex-wrap:wrap">'
          + '<a class="btn-mini" href="/api/documents/' + d.id + '/receipt.pdf" target="_blank" rel="noopener">Document</a>'
          + '<a class="btn-mini" href="/api/documents/' + d.id + '/jobsheet.pdf" target="_blank" rel="noopener">Job sheet</a>'
          + '<a class="btn-mini" href="/api/documents/' + d.id + '/certificates.pdf" target="_blank" rel="noopener">Print certificates</a>'
          + '<span style="flex:1"></span>'
          + '<button class="btn-mini" id="vdEdit">Edit</button>'
          + '<button class="btn-mini" id="vdToggle">' + (d.status === 'active' ? 'Close' : 'Reopen') + '</button>'
          + '</div>';

        body.querySelector('#vdEdit').onclick = function () {
          LAB.closeModal();
          documentModal(data, onChanged);
        };
        body.querySelector('#vdToggle').onclick = async function () {
          try {
            await SJ.api('/api/documents/' + d.id + '/' + (d.status === 'active' ? 'close' : 'reopen'), {});
            SJ.toast(d.status === 'active' ? 'Document closed.' : 'Document reopened.', 'success');
            LAB.closeModal();
            LAB.refreshCounts();
            if (onChanged) onChanged();
          } catch (err) { SJ.toast(err.message, 'error'); }
        };
      }
    });
  }

  /* ---------------------------------------------------------- /receipts */
  LAB.page('/receipts', async function (host, params, query) {
    LAB.setTitle('Reception', 'Intake documents and their certificates');
    var f = { status: query.get('status') || 'active', q: '', page: 1 };

    host.innerHTML =
      '<div class="page-head"><h2>Reception</h2><span class="count" id="rcCount">…</span>'
      + '<span class="spacer"></span><div class="page-actions">'
      + '<button class="btn-mini gold" id="rcNew">New document</button>'
      + '<button class="btn-mini" id="rcNewCust">New customer</button>'
      + '<button class="btn-mini" id="rcToggle">' + (f.status === 'active' ? 'View inactive documents' : 'View active documents') + '</button>'
      + '<button class="btn-mini" id="rcRefresh">Refresh</button>'
      + '</div></div>'
      + '<div class="filters">'
      + '<input class="f-input grow" id="rcSearch" aria-label="Find a document" placeholder="Find by number, name or phone"></div>'
      + '<div class="card" style="padding-top:14px"><div id="rcTable">' + LAB.loading() + '</div></div>';

    async function load() {
      var box = host.querySelector('#rcTable');
      var data = await SJ.api('/api/documents' + LAB.qs({ status: f.status, q: f.q, page: f.page, page_size: 50 }));
      host.querySelector('#rcCount').textContent = data.total + ' '
        + (f.status === 'active' ? 'active' : 'closed') + ' document' + (data.total === 1 ? '' : 's');

      if (!data.items.length) {
        box.innerHTML = LAB.empty('Nothing here yet',
          f.status === 'active' ? 'Take in goods with New document.' : 'No closed documents.');
        return;
      }
      var pages = Math.max(1, Math.ceil(data.total / data.page_size));
      box.innerHTML = '<div class="table-scroll"><table class="table"><thead><tr>'
        + '<th>Document</th><th>Customer</th><th>Items</th><th>Received</th><th>Delivery</th>'
        + '<th class="actions">Actions</th></tr></thead><tbody>'
        + data.items.map(function (d) {
          return '<tr><td><span class="mono-code">' + d.number + '</span></td>'
            + '<td><strong>' + esc(d.customer_name_snapshot || d.customer_name) + '</strong>'
            + '<span class="sub">' + esc(d.phone_snapshot || d.customer_phone) + '</span></td>'
            + '<td class="mono">' + d.items + '</td>'
            + '<td class="mono">' + esc(d.received_at_display) + '</td>'
            + '<td class="mono">' + esc(d.delivery_date_display) + '</td>'
            + '<td class="actions">'
            + '<button class="linkish" data-view="' + d.id + '">View</button> · '
            + '<button class="linkish" data-edit="' + d.id + '">Edit</button>'
            + (d.status === 'active' ? ' · <button class="linkish" data-close-doc="' + d.id + '">Close</button>' : '')
            + '</td></tr>';
        }).join('')
        + '</tbody></table></div>'
        + '<div class="pager"><span>Page ' + data.page + ' of ' + pages + '</span><span class="btns">'
        + '<button class="btn-mini" data-prev' + (data.page <= 1 ? ' disabled' : '') + '>Previous</button>'
        + '<button class="btn-mini" data-next' + (data.page >= pages ? ' disabled' : '') + '>Next</button>'
        + '</span></div>';

      box.querySelector('[data-prev]').onclick = function () { f.page -= 1; load(); };
      box.querySelector('[data-next]').onclick = function () { f.page += 1; load(); };
      box.querySelectorAll('[data-view]').forEach(function (b) {
        b.onclick = function () { viewDocument(Number(b.getAttribute('data-view')), load); };
      });
      box.querySelectorAll('[data-edit]').forEach(function (b) {
        b.onclick = async function () {
          var full = await SJ.api('/api/documents/' + b.getAttribute('data-edit'));
          documentModal(full, load);
        };
      });
      box.querySelectorAll('[data-close-doc]').forEach(function (b) {
        b.onclick = async function () {
          var ok = await LAB.confirm('Close document?', 'It moves to the inactive list.', 'Close');
          if (!ok) return;
          await SJ.api('/api/documents/' + b.getAttribute('data-close-doc') + '/close', {});
          SJ.toast('Document closed.', 'success');
          LAB.refreshCounts();
          load();
        };
      });
    }

    var timer;
    host.querySelector('#rcSearch').oninput = function () {
      f.q = this.value; f.page = 1;
      clearTimeout(timer); timer = setTimeout(load, 260);
    };
    host.querySelector('#rcNew').onclick = function () { documentModal(null, load); };
    host.querySelector('#rcNewCust').onclick = function () { LAB.newCustomerModal('', null); };
    host.querySelector('#rcRefresh').onclick = load;
    host.querySelector('#rcToggle').onclick = function () {
      f.status = f.status === 'active' ? 'closed' : 'active';
      f.page = 1;
      this.textContent = f.status === 'active' ? 'View inactive documents' : 'View active documents';
      load();
    };

    await load();
  });

  LAB.documentModal = documentModal;
})();
