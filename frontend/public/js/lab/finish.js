/* The Finish certificate page (§6.6) with the Description Builder (§8). */
(function () {
  'use strict';
  var esc = LAB.esc;

  var STONES = ['Natural Diamonds', 'Lab Grown Diamonds', 'Moissanite', 'Cubic Zirconia'];
  var POLISH = ['', 'Partly Rhodium Plated', 'Rhodium Plated'];
  var METALS = ['Yellow Gold', 'White Gold', 'Rose Gold', 'Gold', 'Platinum', 'Silver', 'Two Tone Gold'];

  function opts(values, current) {
    return values.map(function (v) {
      return '<option value="' + esc(v) + '"' + (String(current || '') === v ? ' selected' : '') + '>'
        + (v === '' ? '— none —' : esc(v)) + '</option>';
    }).join('');
  }

  LAB.page(/^\/finish\/(\d+)$/, async function (host, params) {
    var id = params[0];
    var data = await SJ.api('/api/certificates/' + id + '/edit');
    var c = data.certificate;
    var photo = data.photo;
    var b = data.builder_state || {};
    var notes = data.receipt_notes || {};
    var sug = data.suggestions || {};

    LAB.setTitle(data.heading || 'Finish', c.cert_no + ' · ' + c.customer.name);

    var noteRows = [
      ['Report type', notes.report_type], ['Report number', notes.report_number],
      ['Report serial', notes.report_serial], ['Pcs', notes.pcs], ['Ct wt', notes.ctwt],
      ['Metal', notes.metal], ['Weight', notes.weight], ['Description', notes.description],
      ['Style', notes.style]
    ].filter(function (r) { return r[1] !== undefined && r[1] !== null && r[1] !== ''; });

    host.innerHTML =
      '<div class="finish-head">'
      + '<div><h2>' + esc(data.heading || 'Finish') + '</h2>'
      + '<p class="codes"><b>' + esc(c.cert_no) + '</b> ' + esc(c.long_code)
      + ' · <a href="/cert/' + esc(c.cert_no) + '" target="_blank" rel="noopener">view</a></p></div>'
      + '<span style="flex:1"></span>'
      + '<div class="page-actions">' + LAB.statusPill(c.status)
      + '<a class="btn-mini" data-link href="/all">Back to list</a></div></div>'

      + '<div id="resultBox"></div>'

      + '<div class="finish-grid">'
      /* ---- left: photo + notes + templates ---- */
      + '<div><div class="card">'
      + '<div class="photo-box" id="photoBox">'
      + (photo ? '<img src="' + esc(photo.url) + '" alt="">' : '<span class="ph">Image missing</span>')
      + '</div>'
      + '<div class="photo-actions">'
      + '<button class="btn-mini" id="btnReplace">Replace image</button>'
      + '<button class="btn-mini" id="btnInbox">From inbox</button>'
      + '<button class="btn-mini" id="btnCrop"' + (photo ? '' : ' disabled') + '>Crop / rotate</button>'
      + '<button class="btn-mini" id="btnEnhance"' + (photo ? '' : ' disabled') + '>Enhance</button>'
      + '</div>'
      + '<input type="file" id="photoFile" accept="image/*" hidden>'
      + '</div>'

      + '<div class="card" style="margin-top:16px"><div class="card-head"><h3>Notes from Receipt</h3></div>'
      + (noteRows.length
        ? '<dl class="notes-list">' + noteRows.map(function (r) {
          return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(String(r[1])) + '</dd>';
        }).join('') + '</dl>'
        : '<p class="f-hint" style="margin:0">Created without a reception document.</p>')
      + '</div></div>'

      /* ---- right: the fields ---- */
      + '<div><div class="card">'
      + '<div class="card-head"><h3>Certificate</h3>'
      + '<span class="pill pill-gold">Short code ' + c.serial_no + '</span></div>'

      + '<label class="f-label">Description</label>'
      + '<textarea class="f-area" id="fDesc" rows="3">' + esc(c.description || '') + '</textarea>'

      + '<div class="form-grid" style="margin-top:14px">'
      + '<div><label class="f-label">Shape / Cut</label>'
      + '<input class="f-input" id="fShape" value="' + esc(c.shape_cut || '') + '" autocomplete="off"></div>'
      + '<div><label class="f-label">Total estimated weight</label>'
      + '<input class="f-input" id="fWeight" value="' + esc(c.total_est_weight || '') + '" placeholder="e.g. 5.7"></div>'
      + '<div><label class="f-label">Colour</label>'
      + '<input class="f-input" id="fColor" value="' + esc(c.color || '') + '" autocomplete="off"></div>'
      + '<div><label class="f-label">Clarity</label>'
      + '<input class="f-input" id="fClarity" value="' + esc(c.clarity || '') + '" autocomplete="off"></div>'
      + '<div class="full"><label class="f-label">Comments</label>'
      + '<textarea class="f-area" id="fComments" rows="2">' + esc(c.comments || '') + '</textarea>'
      + '<p class="f-hint">Click one to fill the comments</p>'
      + '<div class="tmpl-list">' + data.comment_templates.map(function (t) {
        return '<button type="button" data-tmpl="' + esc(t.text) + '">' + esc(t.text) + '</button>';
      }).join('') + '</div></div>'
      + '<div><label class="f-label">Report format</label>'
      + '<input class="f-input" id="fFormat" value="' + esc(c.report_format || 'CC') + '" autocomplete="off"></div>'
      + '</div>'

      + '<div style="display:flex;gap:8px;margin-top:18px;flex-wrap:wrap">'
      + '<button class="btn-mini" id="btnDraft">Save draft</button>'
      + '<span style="flex:1"></span>'
      + (LAB.state.me.role === 'admin' ? '<button class="btn-mini danger" id="btnDelete">Delete</button>' : '')
      + '<button class="btn-mini gold" id="btnFinish">Finish certificate</button>'
      + '</div></div>'

      /* ---- builder ---- */
      + '<div class="card builder"><div class="card-head"><h3>Description builder</h3></div>'
      + '<div class="builder-grid">'
      + '<div><label class="f-label">Metal</label><select class="f-select" id="bMetal">'
      + opts([''].concat(METALS), b.metal) + '</select></div>'
      + '<div><label class="f-label">Item</label><input class="f-input" id="bItem" value="' + esc(b.item || '') + '" autocomplete="off"></div>'
      + '<div><label class="f-label">Polish (if)</label><select class="f-select" id="bPolish">'
      + opts(POLISH, b.polish) + '</select></div>'
      + '<div><label class="f-label">Gross weight (g)</label><input class="f-input" id="bWeight" inputmode="decimal" value="' + esc(LAB.num(b.weight_g)) + '"></div>'
      + '<div><label class="f-label">Stone pieces count</label><input class="f-input" id="bPcs" inputmode="numeric" value="' + esc(b.pcs != null ? b.pcs : '') + '"></div>'
      + '<div><label class="f-label">Stone *</label><select class="f-select" id="bStone">'
      + opts([''].concat(STONES), b.stone) + '</select></div>'
      + '<div><label class="f-label">Gemstones count</label><input class="f-input" id="bGem" inputmode="numeric" value="' + esc(b.gem_count != null ? b.gem_count : '') + '"></div>'
      + '<div><label class="f-label">Coloured stones count</label><input class="f-input" id="bColored" inputmode="numeric" value="' + esc(b.colored_count != null ? b.colored_count : '') + '"></div>'
      + '<div><label class="f-label">Carat weight</label><input class="f-input" id="bCt" inputmode="decimal" value="' + esc(LAB.num(b.ct_wt)) + '"></div>'
      + '</div>'
      + '<button class="btn-mini wand" id="btnWand" style="margin-top:14px">✦ Magic wand</button>'
      + '</div></div></div>';

    /* ---------------------------------------------------------- wiring */
    LAB.combo(host.querySelector('#fColor'), sug.color || []);
    LAB.combo(host.querySelector('#fClarity'), sug.clarity || []);
    LAB.combo(host.querySelector('#fShape'), sug.shape_cut || []);
    LAB.combo(host.querySelector('#fFormat'), sug.report_format || ['CC', 'A4']);
    LAB.combo(host.querySelector('#bItem'), sug.item_description || []);

    host.querySelectorAll('[data-tmpl]').forEach(function (btn) {
      btn.onclick = function () {
        var text = btn.getAttribute('data-tmpl');
        var style = (notes.style || '').trim();
        if (style && /Style #$/.test(text)) text += ' ' + style;
        host.querySelector('#fComments').value = text;
      };
    });

    function builderInputs() {
      return {
        metal: host.querySelector('#bMetal').value,
        item: host.querySelector('#bItem').value,
        polish: host.querySelector('#bPolish').value,
        weight_g: host.querySelector('#bWeight').value,
        pcs: host.querySelector('#bPcs').value,
        stone: host.querySelector('#bStone').value,
        gem_count: host.querySelector('#bGem').value,
        colored_count: host.querySelector('#bColored').value,
        ct_wt: host.querySelector('#bCt').value
      };
    }

    function fields() {
      return {
        description: host.querySelector('#fDesc').value,
        shape_cut: host.querySelector('#fShape').value,
        total_est_weight: host.querySelector('#fWeight').value,
        color: host.querySelector('#fColor').value,
        clarity: host.querySelector('#fClarity').value,
        comments: host.querySelector('#fComments').value,
        report_format: host.querySelector('#fFormat').value,
        builder_state: builderInputs()
      };
    }

    host.querySelector('#btnWand').onclick = async function () {
      var btn = this;
      btn.disabled = true;
      try {
        var out = await SJ.api('/api/description/build', {
          certificate_id: c.id,
          inputs: builderInputs(),
          current: {
            shape_cut: host.querySelector('#fShape').value,
            comments: host.querySelector('#fComments').value,
            total_est_weight: host.querySelector('#fWeight').value
          }
        });
        host.querySelector('#fDesc').value = out.description;
        if (out.shape_cut) host.querySelector('#fShape').value = out.shape_cut;
        if (out.total_est_weight) host.querySelector('#fWeight').value = out.total_est_weight;
        host.querySelector('#fComments').value = out.comments;
        SJ.toast('Description built.', 'success');
      } catch (err) {
        SJ.toast(err.message, 'error');
      }
      btn.disabled = false;
    };

    host.querySelector('#btnDraft').onclick = async function () {
      var btn = this;
      btn.disabled = true;
      try {
        await SJ.api('/api/certificates/' + c.id, fields(), 'PATCH');
        SJ.toast('Draft saved.', 'success');
      } catch (err) { SJ.toast(err.message, 'error'); }
      btn.disabled = false;
    };

    host.querySelector('#btnFinish').onclick = async function () {
      var btn = this;
      btn.disabled = true;
      try {
        var res = await SJ.api('/api/certificates/' + c.id + '/finish', fields());
        if (res.needs_confirmation) {
          btn.disabled = false;
          showWarnings(res.warnings);
          return;
        }
        showResult(res);
      } catch (err) {
        btn.disabled = false;
        SJ.toast(err.message, 'error');
      }
    };

    function showWarnings(warnings) {
      var box = host.querySelector('#resultBox');
      box.innerHTML = '<div class="warn-box">Some fields are empty:<ul>'
        + warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('')
        + '</ul><div style="margin-top:10px;display:flex;gap:8px">'
        + '<button class="btn-mini" data-cancel>Go back and fill them</button>'
        + '<button class="btn-mini gold" data-force>Finish anyway</button></div></div>';
      window.scrollTo({ top: 0, behavior: 'smooth' });
      box.querySelector('[data-cancel]').onclick = function () { box.innerHTML = ''; };
      box.querySelector('[data-force]').onclick = async function () {
        this.disabled = true;
        try {
          var payload = fields();
          payload.force = true;
          showResult(await SJ.api('/api/certificates/' + c.id + '/finish', payload));
        } catch (err) { SJ.toast(err.message, 'error'); }
      };
    }

    function showResult(res) {
      var box = host.querySelector('#resultBox');
      box.innerHTML = '<div class="finish-result">'
        + '<h3>Certificate Finished!</h3>'
        + '<p class="short">Short code: ' + res.serial_no + ' · ' + esc(res.cert_no) + '</p>'
        + '<div class="acts">'
        + '<a class="btn-mini gold" href="/cert/' + esc(res.cert_no) + '" target="_blank" rel="noopener">View certificate</a>'
        + '<a class="btn-mini" href="' + esc(res.pdf_url) + '?download=1" target="_blank" rel="noopener">Download PDF</a>'
        + '<a class="btn-mini" href="/api/certificates/' + c.id + '/pdf?print=1" target="_blank" rel="noopener">Print</a>'
        + '<button class="btn-mini" data-wa>Send on WhatsApp</button>'
        + '<button class="btn-mini" data-new>New certificate</button>'
        + '<button class="btn-mini" data-again>Edit again</button>'
        + '</div></div>';
      window.scrollTo({ top: 0, behavior: 'smooth' });
      host.querySelector('#btnFinish').disabled = false;
      LAB.refreshCounts();

      box.querySelector('[data-wa]').onclick = async function () {
        try {
          var r = await SJ.api('/api/certificates/' + c.id + '/share/whatsapp', {});
          window.open(r.url, '_blank');
        } catch (err) { SJ.toast(err.message, 'error'); }
      };
      box.querySelector('[data-new]').onclick = function () { LAB.navigate('/all?new=1'); };
      box.querySelector('[data-again]').onclick = function () { box.innerHTML = ''; };
    }

    var del = host.querySelector('#btnDelete');
    if (del) {
      del.onclick = async function () {
        var ok = await LAB.confirm('Delete certificate?',
          c.cert_no + ' will disappear from lists and its public page.', 'Delete', true);
        if (!ok) return;
        try {
          await SJ.api('/api/certificates/' + c.id, null, 'DELETE');
          SJ.toast('Certificate deleted.', 'success');
          LAB.navigate('/all');
        } catch (err) { SJ.toast(err.message, 'error'); }
      };
    }

    /* ------------------------------------------------------- photo tools */
    var file = host.querySelector('#photoFile');
    host.querySelector('#btnReplace').onclick = function () { file.click(); };
    file.onchange = async function () {
      if (!file.files[0]) return;
      var form = new FormData();
      form.append('photo', file.files[0]);
      host.querySelector('#photoBox').innerHTML = '<span class="ph"><span class="spin"></span></span>';
      try {
        var res = await fetch('/api/certificates/' + c.id + '/photo', { method: 'POST', body: form });
        var out = await res.json();
        if (!res.ok) throw new Error(out.error || 'Upload failed');
        setPhoto(out.photo);
        SJ.toast('Photo saved.', 'success');
      } catch (err) {
        SJ.toast(err.message, 'error');
        setPhoto(photo);
      }
      file.value = '';
    };

    function setPhoto(p) {
      photo = p;
      host.querySelector('#photoBox').innerHTML = p
        ? '<img src="' + esc(p.url) + '?v=' + Date.now() + '" alt="">'
        : '<span class="ph">Image missing</span>';
      host.querySelector('#btnCrop').disabled = !p;
      host.querySelector('#btnEnhance').disabled = !p;
    }

    host.querySelector('#btnInbox').onclick = function () {
      LAB.modal({
        title: 'Photos in the inbox',
        size: 'wide',
        body: LAB.loading(),
        onOpen: async function (m) {
          var body = m.querySelector('.modal-body');
          var res = await SJ.api('/api/photos/inbox');
          if (!res.items.length) {
            body.innerHTML = LAB.empty('The inbox is empty', 'Upload photos from the sidebar first.');
            return;
          }
          body.innerHTML = '<div class="inbox-grid">' + res.items.map(function (p) {
            return '<button class="inbox-item" type="button" data-pid="' + p.id + '">'
              + '<img src="' + esc(p.thumb || p.url) + '" alt="">'
              + '<span class="cap">' + esc(p.original_name || ('#' + p.id)) + '</span></button>';
          }).join('') + '</div>';
          body.querySelectorAll('[data-pid]').forEach(function (btn) {
            btn.onclick = async function () {
              try {
                var out = await SJ.api('/api/certificates/' + c.id + '/photo/from-inbox',
                  { photo_id: Number(btn.getAttribute('data-pid')) });
                LAB.closeModal();
                setPhoto(out.photo);
                SJ.toast('Photo saved.', 'success');
                LAB.refreshCounts();
              } catch (err) { SJ.toast(err.message, 'error'); }
            };
          });
        }
      });
    };

    host.querySelector('#btnEnhance').onclick = async function () {
      var btn = this;
      btn.disabled = true;
      try {
        var out = await SJ.api('/api/photos/' + photo.id + '/enhance', { whiten: true });
        setPhoto(out.photo);
        SJ.toast('Photo enhanced.', 'success');
      } catch (err) { SJ.toast(err.message, 'error'); btn.disabled = false; }
    };

    host.querySelector('#btnCrop').onclick = function () {
      LAB.modal({
        title: 'Crop / rotate',
        body: '<p class="f-hint" style="margin-top:0">Values are in pixels of the stored image ('
          + (photo.width || '?') + ' × ' + (photo.height || '?') + '). Leave the box empty to rotate only.</p>'
          + '<div class="form-grid">'
          + '<div><label class="f-label">Left (x)</label><input class="f-input" id="crX" value="0"></div>'
          + '<div><label class="f-label">Top (y)</label><input class="f-input" id="crY" value="0"></div>'
          + '<div><label class="f-label">Width</label><input class="f-input" id="crW" value="' + (photo.width || '') + '"></div>'
          + '<div><label class="f-label">Height</label><input class="f-input" id="crH" value="' + (photo.height || '') + '"></div>'
          + '<div><label class="f-label">Rotate</label><select class="f-select" id="crR">'
          + '<option value="0">None</option><option value="90">90°</option>'
          + '<option value="180">180°</option><option value="270">270°</option></select></div>'
          + '</div>',
        foot: '<button class="btn-mini" data-close>Cancel</button>'
          + '<button class="btn-mini gold" id="crGo">Apply</button>',
        onOpen: function (m) {
          m.querySelector('#crGo').onclick = async function () {
            this.disabled = true;
            try {
              var out = await SJ.api('/api/photos/' + photo.id + '/crop', {
                x: Number(m.querySelector('#crX').value) || 0,
                y: Number(m.querySelector('#crY').value) || 0,
                w: Number(m.querySelector('#crW').value) || 0,
                h: Number(m.querySelector('#crH').value) || 0,
                rotate: Number(m.querySelector('#crR').value) || 0
              });
              LAB.closeModal();
              setPhoto(out.photo);
              SJ.toast('Photo updated.', 'success');
            } catch (err) { this.disabled = false; SJ.toast(err.message, 'error'); }
          };
        }
      });
    };
  });
})();
