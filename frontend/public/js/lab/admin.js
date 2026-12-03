/* Account (§10) and Administration: users, lab settings, lists, audit trail. */
(function () {
  'use strict';
  var esc = LAB.esc;

  /* ---------------------------------------------------------- /account */
  LAB.page('/account', async function (host) {
    LAB.setTitle('Account', LAB.state.me.username);
    host.innerHTML = '<div class="grid-2">'
      + '<div class="card"><div class="card-head"><h3>Your details</h3></div>'
      + '<label class="f-label" for="acName">Display name</label>'
      + '<input class="f-input" id="acName" value="' + esc(LAB.state.me.display_name) + '">'
      + '<p class="f-hint">Username <strong>' + esc(LAB.state.me.username) + '</strong> · role '
      + esc(LAB.state.me.role) + '</p>'
      + '<button class="btn-mini gold" id="acSaveName" style="margin-top:12px">Save name</button></div>'

      + '<div class="card"><div class="card-head"><h3>Change password</h3></div>'
      + '<form id="pwForm" autocomplete="off">'
      + '<label class="f-label" for="acCur">Current password</label>'
      + '<input class="f-input" type="password" id="acCur" autocomplete="current-password">'
      + '<label class="f-label" for="acNew" style="margin-top:12px">New password</label>'
      + '<input class="f-input" type="password" id="acNew" autocomplete="new-password" placeholder="At least 8 characters">'
      + '<button class="btn-mini gold" id="acSavePw" type="button" style="margin-top:12px">Change password</button>'
      + '</form></div>'
      + '</div>';

    host.querySelector('#acSaveName').onclick = async function () {
      try {
        var res = await SJ.api('/api/me', { display_name: host.querySelector('#acName').value }, 'PATCH');
        LAB.state.me = res.user;
        document.getElementById('sideName').textContent = res.user.display_name;
        SJ.toast('Name saved.', 'success');
      } catch (err) { SJ.toast(err.message, 'error'); }
    };

    host.querySelector('#acSavePw').onclick = async function () {
      try {
        await SJ.api('/api/me', {
          current_password: host.querySelector('#acCur').value,
          password: host.querySelector('#acNew').value
        }, 'PATCH');
        host.querySelector('#acCur').value = '';
        host.querySelector('#acNew').value = '';
        SJ.toast('Password changed.', 'success');
      } catch (err) { SJ.toast(err.message, 'error'); }
    };
  });

  /* --------------------------------------------------- /administration */
  LAB.page('/administration', async function (host) {
    if (LAB.state.me.role !== 'admin') {
      host.innerHTML = LAB.empty('Administrators only', 'Ask an admin for access.');
      LAB.setTitle('Administration');
      return;
    }
    LAB.setTitle('Administration', 'Users, lab settings and reference lists');

    host.innerHTML = '<div class="tabs" id="adTabs">'
      + '<button data-tab="users" aria-selected="true">Users</button>'
      + '<button data-tab="lab">Lab settings</button>'
      + '<button data-tab="lists">Lists</button>'
      + '<button data-tab="comments">Comment templates</button>'
      + '<button data-tab="audit">Audit log</button>'
      + '</div><div id="adBody">' + LAB.loading() + '</div>';

    var body = host.querySelector('#adBody');
    var tabs = {
      users: usersTab, lab: labTab, lists: listsTab, comments: commentsTab, audit: auditTab
    };

    host.querySelectorAll('#adTabs button').forEach(function (b) {
      b.onclick = function () {
        host.querySelectorAll('#adTabs button').forEach(function (x) {
          x.setAttribute('aria-selected', String(x === b));
        });
        body.innerHTML = LAB.loading();
        tabs[b.getAttribute('data-tab')](body);
      };
    });

    await usersTab(body);
  });

  async function usersTab(box) {
    var data = await SJ.api('/api/admin/users');
    box.innerHTML = '<div class="card">'
      + '<div class="card-head"><h3>Users</h3><button class="btn-mini gold" id="adNewUser">Add user</button></div>'
      + '<div class="table-scroll"><table class="table"><thead><tr><th>Username</th><th>Name</th>'
      + '<th>Role</th><th>Active</th><th class="actions">Actions</th></tr></thead><tbody>'
      + data.items.map(function (u) {
        return '<tr><td class="mono-code">' + esc(u.username) + '</td>'
          + '<td>' + esc(u.display_name) + '</td>'
          + '<td><select class="f-select" data-role="' + u.id + '" style="height:34px;width:auto">'
          + ['admin', 'staff', 'grader'].map(function (r) {
            return '<option value="' + r + '"' + (u.role === r ? ' selected' : '') + '>' + r + '</option>';
          }).join('') + '</select></td>'
          + '<td><input type="checkbox" data-active="' + u.id + '"' + (u.is_active ? ' checked' : '') + '></td>'
          + '<td class="actions"><button class="linkish" data-pw="' + u.id + '">Reset password</button></td></tr>';
      }).join('') + '</tbody></table></div></div>';

    box.querySelectorAll('[data-role]').forEach(function (sel) {
      sel.onchange = async function () {
        try {
          await SJ.api('/api/admin/users/' + sel.getAttribute('data-role'), { role: sel.value }, 'PATCH');
          SJ.toast('Role updated.', 'success');
        } catch (err) { SJ.toast(err.message, 'error'); usersTab(box); }
      };
    });
    box.querySelectorAll('[data-active]').forEach(function (cb) {
      cb.onchange = async function () {
        try {
          await SJ.api('/api/admin/users/' + cb.getAttribute('data-active'), { is_active: cb.checked }, 'PATCH');
          SJ.toast('User updated.', 'success');
        } catch (err) { SJ.toast(err.message, 'error'); usersTab(box); }
      };
    });
    box.querySelectorAll('[data-pw]').forEach(function (b) {
      b.onclick = function () {
        LAB.modal({
          title: 'Reset password',
          body: '<label class="f-label" for="rpPw">New password</label>'
            + '<input class="f-input" id="rpPw" type="password" placeholder="At least 8 characters">',
          foot: '<button class="btn-mini" data-close>Cancel</button>'
            + '<button class="btn-mini gold" id="rpGo">Set password</button>',
          onOpen: function (m) {
            m.querySelector('#rpGo').onclick = async function () {
              try {
                await SJ.api('/api/admin/users/' + b.getAttribute('data-pw'),
                  { password: m.querySelector('#rpPw').value }, 'PATCH');
                LAB.closeModal();
                SJ.toast('Password set.', 'success');
              } catch (err) { SJ.toast(err.message, 'error'); }
            };
          }
        });
      };
    });

    box.querySelector('#adNewUser').onclick = function () {
      LAB.modal({
        title: 'Add user',
        body: '<div class="form-grid">'
          + '<div><label class="f-label">Username</label><input class="f-input" id="nuUser"></div>'
          + '<div><label class="f-label">Display name</label><input class="f-input" id="nuName"></div>'
          + '<div><label class="f-label">Role</label><select class="f-select" id="nuRole">'
          + '<option value="staff">staff</option><option value="grader">grader</option>'
          + '<option value="admin">admin</option></select></div>'
          + '<div><label class="f-label">Password</label><input class="f-input" type="password" id="nuPw"></div>'
          + '</div>',
        foot: '<button class="btn-mini" data-close>Cancel</button>'
          + '<button class="btn-mini gold" id="nuGo">Create</button>',
        onOpen: function (m) {
          m.querySelector('#nuGo').onclick = async function () {
            this.disabled = true;
            try {
              await SJ.api('/api/admin/users', {
                username: m.querySelector('#nuUser').value,
                display_name: m.querySelector('#nuName').value,
                role: m.querySelector('#nuRole').value,
                password: m.querySelector('#nuPw').value
              });
              LAB.closeModal();
              SJ.toast('User created.', 'success');
              usersTab(box);
            } catch (err) { this.disabled = false; SJ.toast(err.message, 'error'); }
          };
        }
      });
    };
  }

  async function labTab(box) {
    var res = await SJ.api('/api/admin/lab');
    var l = res.lab;
    var FIELDS = [
      ['name', 'Lab name'], ['short_name', 'Short name'], ['cert_prefix', 'Certificate prefix'],
      ['plan_name', 'Plan name'], ['address', 'Address'], ['phone', 'Phone'],
      ['gstin', 'Lab GSTIN'], ['terms_url', 'Terms URL'], ['logo_url', 'Logo URL'],
      ['default_report_format', 'Default report format'], ['whatsapp_template', 'WhatsApp message']
    ];
    box.innerHTML = '<div class="card"><div class="card-head"><h3>Lab settings</h3>'
      + '<span class="pill pill-gold">' + esc(l.lab_code) + '</span></div>'
      + '<div class="form-grid">'
      + FIELDS.map(function (f) {
        return '<div' + (f[0] === 'whatsapp_template' || f[0] === 'address' ? ' class="full"' : '') + '>'
          + '<label class="f-label">' + esc(f[1]) + '</label>'
          + '<input class="f-input" data-lab="' + f[0] + '" value="' + esc(l[f[0]] || '') + '"></div>';
      }).join('')
      + '<div><label class="f-label">Certificate quota</label>'
      + '<input class="f-input" data-lab="plan_cert_quota" value="' + esc(l.plan_cert_quota || '') + '"></div>'
      + '<div><label class="f-label">Plan period start</label>'
      + '<input class="f-input" type="date" data-lab="plan_period_start" value="'
      + esc(l.plan_period_start ? String(l.plan_period_start).slice(0, 10) : '') + '"></div>'
      + '<div><label class="f-label">Plan period end</label>'
      + '<input class="f-input" type="date" data-lab="plan_period_end" value="'
      + esc(l.plan_period_end ? String(l.plan_period_end).slice(0, 10) : '') + '"></div>'
      + '</div>'
      + '<p class="f-hint">The certificate prefix changes only new certificates — existing numbers never change.</p>'
      + '<button class="btn-mini gold" id="labSave" style="margin-top:14px">Save settings</button></div>';

    box.querySelector('#labSave').onclick = async function () {
      var payload = {};
      box.querySelectorAll('[data-lab]').forEach(function (i) { payload[i.getAttribute('data-lab')] = i.value; });
      try {
        await SJ.api('/api/admin/lab', payload, 'PATCH');
        SJ.toast('Lab settings saved.', 'success');
      } catch (err) { SJ.toast(err.message, 'error'); }
    };
  }

  async function listsTab(box) {
    var res = await SJ.api('/api/admin/lookups');
    var kinds = Object.keys(res.kinds).sort();
    box.innerHTML = '<div class="card"><div class="card-head"><h3>Reference lists</h3></div>'
      + '<p class="f-hint">One value per line. These feed the dropdowns in Reception and the Finish page.</p>'
      + '<div class="grid-2" style="margin-top:14px">'
      + kinds.map(function (k) {
        return '<div><label class="f-label">' + esc(k.replace(/_/g, ' ')) + '</label>'
          + '<textarea class="f-area" rows="6" data-kind="' + esc(k) + '">'
          + esc(res.kinds[k].map(function (r) { return r.value; }).join('\n')) + '</textarea>'
          + '<button class="btn-mini" data-save-kind="' + esc(k) + '" style="margin-top:6px">Save ' + esc(k.replace(/_/g, ' ')) + '</button></div>';
      }).join('')
      + '</div></div>';

    box.querySelectorAll('[data-save-kind]').forEach(function (b) {
      b.onclick = async function () {
        var kind = b.getAttribute('data-save-kind');
        var values = box.querySelector('[data-kind="' + kind + '"]').value
          .split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
        try {
          await SJ.api('/api/admin/lookups/' + encodeURIComponent(kind), { values: values }, 'PUT');
          SJ.toast(kind.replace(/_/g, ' ') + ' saved.', 'success');
        } catch (err) { SJ.toast(err.message, 'error'); }
      };
    });
  }

  async function commentsTab(box) {
    var res = await SJ.api('/api/admin/comment-templates');
    box.innerHTML = '<div class="card"><div class="card-head"><h3>Comment templates</h3></div>'
      + '<p class="f-hint">One per line, in the order graders see them on the Finish page.</p>'
      + '<textarea class="f-area" id="ctText" rows="10" style="margin-top:12px">'
      + esc(res.items.map(function (i) { return i.text; }).join('\n')) + '</textarea>'
      + '<button class="btn-mini gold" id="ctSave" style="margin-top:12px">Save templates</button></div>';

    box.querySelector('#ctSave').onclick = async function () {
      var items = box.querySelector('#ctText').value.split('\n')
        .map(function (s) { return s.trim(); }).filter(Boolean);
      try {
        await SJ.api('/api/admin/comment-templates', { items: items }, 'PUT');
        SJ.toast('Templates saved.', 'success');
      } catch (err) { SJ.toast(err.message, 'error'); }
    };
  }

  async function auditTab(box) {
    var res = await SJ.api('/api/admin/audit?page_size=100');
    box.innerHTML = '<div class="card"><div class="card-head"><h3>Audit log</h3>'
      + '<span class="count">' + res.total + ' entries</span></div>'
      + (res.items.length
        ? '<div class="table-scroll"><table class="table"><thead><tr><th>When</th><th>User</th>'
          + '<th>Entity</th><th>Action</th><th>Details</th></tr></thead><tbody>'
          + res.items.map(function (a) {
            return '<tr><td class="mono">' + esc(LAB.fmtDateTime(a.at)) + '</td>'
              + '<td>' + esc(a.user_name || '—') + '</td>'
              + '<td>' + esc(a.entity) + ' #' + esc(a.entity_id) + '</td>'
              + '<td><span class="pill">' + esc(a.action) + '</span></td>'
              + '<td><div class="desc-cell">' + esc(a.diff ? JSON.stringify(a.diff) : '') + '</div></td></tr>';
          }).join('') + '</tbody></table></div>'
        : LAB.empty('Nothing logged yet', 'Entries appear as staff create and finish certificates.'))
      + '</div>';
  }
})();
