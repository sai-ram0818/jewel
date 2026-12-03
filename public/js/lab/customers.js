/* Customers (§6.3): the /dumpusers list, the New Customer modal and the edit sheet. */
(function () {
  'use strict';
  var esc = LAB.esc;

  /* Shared with Reception, which can create a customer mid-intake. */
  function newCustomerModal(prefillPhone, onCreated) {
    LAB.modal({
      title: 'New customer',
      sub: 'Phone is the primary key — it must be a 10-digit Indian mobile.',
      body: '<div class="form-grid">'
        + '<div><label class="f-label">Phone</label>'
        + '<input class="f-input" id="cuPhone" aria-label="Phone" inputmode="tel" value="' + esc(prefillPhone || '') + '" placeholder="9XXXXXXXXX"></div>'
        + '<div><label class="f-label">Name / organisation</label><input class="f-input" id="cuName"></div>'
        + '<div class="full"><label class="f-label">Contact person</label><input class="f-input" id="cuContact"></div>'
        + '</div><p class="f-hint" id="cuErr" style="color:var(--danger)"></p>',
      foot: '<button class="btn-mini" data-close>Cancel</button>'
        + '<button class="btn-mini gold" id="cuSave">Create customer</button>',
      onOpen: function (m) {
        var save = m.querySelector('#cuSave');
        m.querySelector(prefillPhone ? '#cuName' : '#cuPhone').focus();
        save.onclick = async function () {
          save.disabled = true;
          m.querySelector('#cuErr').textContent = '';
          try {
            var res = await SJ.api('/api/customers', {
              phone: m.querySelector('#cuPhone').value,
              name: m.querySelector('#cuName').value,
              contact_person: m.querySelector('#cuContact').value
            });
            LAB.closeModal();
            SJ.toast('Customer Created.', 'success');
            LAB.refreshCounts();
            if (onCreated) onCreated(res.customer);
          } catch (err) {
            save.disabled = false;
            if (err.status === 409 && err.data && err.data.details) {
              m.querySelector('#cuErr').textContent = 'That phone already belongs to '
                + err.data.details.customer.name + '.';
              return;
            }
            m.querySelector('#cuErr').textContent = err.message;
          }
        };
      }
    });
  }

  function editCustomerModal(id, onSaved) {
    LAB.modal({
      title: 'Customer',
      size: 'wide',
      body: LAB.loading(),
      onOpen: async function (m) {
        var body = m.querySelector('.modal-body');
        var data;
        try {
          data = await SJ.api('/api/customers/' + id);
        } catch (err) { body.innerHTML = LAB.empty('Could not load', err.message); return; }
        var c = data.customer;

        m.querySelector('.modal-head h3').textContent = c.name;
        var sub = document.createElement('p');
        sub.className = 'sub';
        sub.textContent = c.code + ' · ' + c.phone;
        m.querySelector('.modal-head h3').after(sub);

        body.innerHTML = '<div class="form-grid">'
          + '<div><label class="f-label">Name / organisation</label><input class="f-input" id="edName" value="' + esc(c.name) + '"></div>'
          + '<div><label class="f-label">Phone</label><input class="f-input" id="edPhone" value="' + esc(c.phone) + '"></div>'
          + '<div class="full"><label class="f-label">Address</label><textarea class="f-area" id="edAddr">' + esc(c.address || '') + '</textarea></div>'
          + '<div><label class="f-label">GSTIN</label><input class="f-input" id="edGst" value="' + esc(c.gst || '') + '"></div>'
          + '<div><label class="f-label">Default report format</label>'
          + '<select class="f-select" id="edFmt">'
          + '<option value="">Latest one used (automatic)</option>'
          + ['CC', 'A4'].map(function (v) {
            return '<option value="' + v + '"' + (c.default_report_format === v ? ' selected' : '') + '>' + v + '</option>';
          }).join('')
          + '</select><p class="f-hint">New certificates of this customer start with this format.</p></div>'
          + '</div>'

          + '<div class="card" style="margin-top:18px;padding:16px">'
          + '<div class="card-head" style="margin-bottom:10px"><h3 style="font-size:14px">Membership</h3>'
          + '<span class="pill ' + (c.is_member ? 'pill-green' : '') + '" id="memPill">'
          + (c.is_member ? 'Member until ' + esc(c.membership_until_display) : 'Not a member!') + '</span></div>'
          + '<div style="display:flex;gap:8px;align-items:flex-end">'
          + '<div><label class="f-label">Duration (in years)</label>'
          + '<input class="f-input" id="memYears" type="number" min="1" max="25" value="1" style="width:120px"></div>'
          + '<button class="btn-mini" id="memAdd">Add</button></div></div>'

          + '<div style="display:flex;gap:8px;margin-top:18px;flex-wrap:wrap">'
          + '<a class="btn-mini" data-link href="/all?customer=' + c.id + '">View certificates ('
          + data.certificates + ')</a>'
          + '<span style="flex:1"></span>'
          + (LAB.state.me.role === 'admin'
            ? '<button class="btn-mini danger" id="edDelete">Delete customer</button>' : '')
          + '<button class="btn-mini gold" id="edSave">Save changes</button>'
          + '</div>';

        body.querySelector('#edSave').onclick = async function () {
          var btn = this;
          btn.disabled = true;
          try {
            await SJ.api('/api/customers/' + c.id, {
              name: body.querySelector('#edName').value,
              phone: body.querySelector('#edPhone').value,
              address: body.querySelector('#edAddr').value,
              gst: body.querySelector('#edGst').value,
              default_report_format: body.querySelector('#edFmt').value
            }, 'PATCH');
            SJ.toast('Customer saved.', 'success');
            LAB.closeModal();
            if (onSaved) onSaved();
          } catch (err) { btn.disabled = false; SJ.toast(err.message, 'error'); }
        };

        body.querySelector('#memAdd').onclick = async function () {
          try {
            var res = await SJ.api('/api/customers/' + c.id + '/membership',
              { years: Number(body.querySelector('#memYears').value) });
            var pill = body.querySelector('#memPill');
            pill.className = 'pill pill-green';
            pill.textContent = 'Member until ' + res.customer.membership_until_display;
            SJ.toast('Membership extended.', 'success');
          } catch (err) { SJ.toast(err.message, 'error'); }
        };

        var del = body.querySelector('#edDelete');
        if (del) {
          del.onclick = async function () {
            var ok = await LAB.confirm('Delete customer?',
              c.name + ' will be hidden from lists. Their certificates are kept.', 'Delete', true);
            if (!ok) return;
            try {
              await SJ.api('/api/customers/' + c.id, null, 'DELETE');
              SJ.toast('Customer deleted.', 'success');
              LAB.closeModal();
              if (onSaved) onSaved();
            } catch (err) { SJ.toast(err.message, 'error'); }
          };
        }
      }
    });
  }

  /* ------------------------------------------------------------- /dumpusers */
  LAB.page('/dumpusers', async function (host, params, query) {
    LAB.setTitle('Customers', 'Everyone who submits goods to the lab');
    var f = { q: query.get('q') || '', page: 1 };

    host.innerHTML =
      '<div class="page-head"><h2>Customers</h2><span class="count" id="cuCount">…</span>'
      + '<span class="spacer"></span><div class="page-actions">'
      + '<button class="btn-mini gold" id="cuNew">+ New customer</button></div></div>'
      + '<div class="filters">'
      + '<input class="f-input grow" id="cuSearch" aria-label="Find a customer" placeholder="Find by name, phone or code" value="' + esc(f.q) + '">'
      + '</div>'
      + '<div class="card" style="padding-top:14px"><div id="cuTable">' + LAB.loading() + '</div></div>';

    async function load() {
      var box = host.querySelector('#cuTable');
      var data = await SJ.api('/api/customers' + LAB.qs({ q: f.q, page: f.page, page_size: 50 }));
      host.querySelector('#cuCount').textContent = data.total + ' customer' + (data.total === 1 ? '' : 's');
      if (!data.items.length) {
        box.innerHTML = LAB.empty('No customers found', 'Add the first one with + New customer.');
        return;
      }
      var pages = Math.max(1, Math.ceil(data.total / data.page_size));
      box.innerHTML = '<div class="table-scroll"><table class="table"><thead><tr>'
        + '<th>Customer ID</th><th>Code</th><th>Phone</th><th>Name</th><th>Branch</th><th>Membership</th>'
        + '<th class="actions">Actions</th></tr></thead><tbody>'
        + data.items.map(function (c) {
          return '<tr><td class="mono">' + c.id + '</td>'
            + '<td class="mono-code">' + esc(c.code || '—') + '</td>'
            + '<td class="mono">' + esc(c.phone) + '</td>'
            + '<td><strong>' + esc(c.name) + '</strong>'
            + (c.contact_person ? '<span class="sub">' + esc(c.contact_person) + '</span>' : '') + '</td>'
            + '<td class="mono">' + c.branch + '</td>'
            + '<td>' + (c.is_member
              ? '<span class="pill pill-green">Until ' + esc(c.membership_until_display) + '</span>'
              : '<span class="pill">Not a member</span>') + '</td>'
            + '<td class="actions"><a class="linkish" data-link href="/all?customer=' + c.id + '">Certificates</a> · '
            + '<button class="linkish" data-edit="' + c.id + '">Edit</button></td></tr>';
        }).join('')
        + '</tbody></table></div>'
        + '<div class="pager"><span>Page ' + data.page + ' of ' + pages + '</span><span class="btns">'
        + '<button class="btn-mini" data-prev' + (data.page <= 1 ? ' disabled' : '') + '>Previous</button>'
        + '<button class="btn-mini" data-next' + (data.page >= pages ? ' disabled' : '') + '>Next</button>'
        + '</span></div>';

      box.querySelector('[data-prev]').onclick = function () { f.page -= 1; load(); };
      box.querySelector('[data-next]').onclick = function () { f.page += 1; load(); };
      box.querySelectorAll('[data-edit]').forEach(function (b) {
        b.onclick = function () { editCustomerModal(Number(b.getAttribute('data-edit')), load); };
      });
    }

    var timer;
    host.querySelector('#cuSearch').oninput = function () {
      f.q = this.value; f.page = 1;
      clearTimeout(timer);
      timer = setTimeout(load, 260);
    };
    host.querySelector('#cuNew').onclick = function () { newCustomerModal('', load); };

    await load();
  });

  LAB.newCustomerModal = newCustomerModal;
  LAB.editCustomerModal = editCustomerModal;
})();
