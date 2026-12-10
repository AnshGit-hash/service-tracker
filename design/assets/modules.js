/* Module catalogue + dependency rules used by every prototype. Names follow PRD section 5.2 (Founder-facing wording).
   In the product this list comes from the API (module catalogue); see DESIGN.md "Data each screen needs". */
(function () {
  var GROUPS = [
    { id: 'repairs', name: 'Repairs and service' },
    { id: 'field', name: 'Field work' },
    { id: 'inventory', name: 'Products and stock' },
    { id: 'money', name: 'Billing and reports' },
    { id: 'comms', name: 'Messaging and access' },
    { id: 'team', name: 'Team and records' }
  ];
  var M = [
    ['M1', 'Service Requests (RMA)', 'Log, track and close repair jobs, with timeline, PDFs and Excel export.', 'repairs', []],
    ['M2', 'Customer Portal', 'Customers raise pre-service requests and follow their jobs.', 'repairs', ['M1']],
    ['M3', 'Public Tracking and Inquiry', 'Anyone can track a job by code or send an inquiry.', 'repairs', ['M1']],
    ['M11', 'Service Centers', 'External repair partners and their logins.', 'repairs', ['M1']],
    ['M12', 'Transport Challans', 'Send items to service centers, receive them back, print challans.', 'repairs', ['M11', 'M9']],
    ['M19', 'Serial Purchase-Date Tracking', 'Warranty dates taken from serial history, with corrections.', 'repairs', ['M1', 'M7']],
    ['M4', 'On-Site Service', 'Field tickets, check-in, daily schedule, parts and warranty checks.', 'field', ['M7']],
    ['M5', 'Engineers', 'Engineer accounts and job assignment.', 'field', ['M4']],
    ['M6', 'Branches and Transfers', 'Branch managers, branch stock and stock transfers.', 'field', ['M4', 'M9']],
    ['M10', 'Installation', 'Installation jobs, items, billing, payment and completion.', 'field', ['M7', 'M8']],
    ['M7', 'Products', 'Product catalogue and serial numbers.', 'inventory', []],
    ['M8', 'Companies', 'Brands and their common details.', 'inventory', []],
    ['M9', 'Stock', 'Replacement stock, direct stock bills, issue from stock.', 'inventory', ['M7']],
    ['M16', 'Contacts', 'Customer and service contacts address book.', 'inventory', []],
    ['M13', 'Billing and History', 'Payments, bills and transaction history.', 'money', ['M1']],
    ['M14', 'Collections and Reports', 'Daily and collections reports.', 'money', ['M13']],
    ['M15', 'Tally Billing', 'Look up billing data from Tally.', 'money', ['M13']],
    ['M18', 'WhatsApp Notifications', 'Automatic WhatsApp messages to customers and staff.', 'comms', []],
    ['M20', 'Mobile App Access', 'Staff, engineers and customers can sign in on the mobile app.', 'comms', []],
    ['M21', 'Employees', 'Employee accounts (the employee limit applies).', 'team', []],
    ['M17', 'Deletion Log', 'Review records that were deleted.', 'team', []]
  ].map(function (r) { return { id: r[0], name: r[1], desc: r[2], group: r[3], req: r[4] }; });

  var BY = {}; M.forEach(function (m) { BY[m.id] = m; });
  var ALL = M.map(function (m) { return m.id; });

  function dependents(id, on) { // modules currently on that need id (directly or through others)
    var out = [], seen = {};
    (function walk(x) { M.forEach(function (m) { if (m.req.indexOf(x) > -1 && on.has(m.id) && !seen[m.id]) { seen[m.id] = 1; out.push(m.id); walk(m.id); } }); })(id);
    return out;
  }
  function missing(id, on) { // modules needed (transitively) that are off
    var out = [], seen = {};
    (function walk(x) { BY[x].req.forEach(function (r) { if (!seen[r]) { seen[r] = 1; if (!on.has(r)) out.push(r); walk(r); } }); })(id);
    return out;
  }
  function names(ids) { return ids.map(function (i) { return BY[i].name; }).join(', '); }

  var PLANS = {
    basic: ['M1', 'M7', 'M8', 'M9', 'M16', 'M17', 'M20', 'M21'],
    pro: ['M1', 'M2', 'M3', 'M4', 'M5', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12', 'M13', 'M14', 'M16', 'M17', 'M18', 'M20', 'M21'],
    enterprise: ALL.slice(),
    legacy: ALL.slice()
  };

  /* renderModules(container, opts)
     opts.on: Set of ids; opts.base: Set for "differs from template" markers (optional);
     opts.mode: 'edit' | 'view'; opts.onChange(set, changedId); opts.offLabel: text for off rows in view mode */
  function renderModules(el, opts) {
    var on = opts.on, base = opts.base, mode = opts.mode || 'edit';
    el.innerHTML = '';
    GROUPS.forEach(function (g) {
      var items = M.filter(function (m) { return m.group === g.id; });
      var cnt = items.filter(function (m) { return on.has(m.id); }).length;
      var box = document.createElement('section'); box.className = 'mod-group';
      box.innerHTML = '<h3>' + g.name + '<span class="n">' + cnt + ' of ' + items.length + ' on</span></h3>';
      items.forEach(function (m) {
        var isOn = on.has(m.id); var diff = base && (base.has(m.id) !== isOn);
        var row = document.createElement('div'); row.className = 'mod ' + (isOn ? 'on' : 'off') + (diff ? ' diff' : '') + (mode === 'view' ? ' view' : '');
        var needs = m.req.length ? '<div class="needs">Needs: ' + names(m.req) + '</div>' : '';
        var badge = diff ? '<span class="badge warning">Differs from plan: ' + (isOn ? 'on' : 'off') + '</span>' : '';
        if (mode === 'view') {
          row.innerHTML = '<span class="tick" aria-hidden="true">' + icon(isOn ? 'check' : 'lock') + '</span>' +
            '<div><div class="nm">' + m.name + '</div><div class="ds">' + (isOn ? m.desc : (opts.offLabel || 'Not included. Contact your provider.')) + '</div></div>' +
            '<span class="badge ' + (isOn ? 'success' : '') + '">' + (isOn ? 'Included' : 'Not included') + '</span>';
        } else {
          var id = 'sw-' + (opts.prefix || 'm') + '-' + m.id;
          row.innerHTML = '<label class="switch"><input type="checkbox" id="' + id + '" ' + (isOn ? 'checked' : '') + ' aria-label="' + m.name + '"><span></span></label>' +
            '<div><div class="nm">' + m.name + ' ' + badge + '</div><div class="ds">' + m.desc + '</div>' + needs + '</div>';
          row.querySelector('input').addEventListener('change', function (ev) { toggle(m.id, ev.target.checked, ev.target); });
        }
        box.appendChild(row);
      });
      el.appendChild(box);
    });

    function toggle(id, wantOn, input) {
      if (wantOn) {
        var miss = missing(id, on);
        if (miss.length) {
          input.checked = false;
          depDialog({ title: BY[id].name + ' needs other modules', body: 'To turn on <b>' + BY[id].name + '</b>, these must also be on: <b>' + names(miss) + '</b>.',
            ok: 'Turn on all ' + (miss.length + 1), onOk: function () { miss.concat([id]).forEach(function (x) { on.add(x); }); finish(id, 'Also turned on: ' + names(miss) + '.'); } });
          return;
        }
        on.add(id); finish(id);
      } else {
        var dep = dependents(id, on);
        if (dep.length) {
          input.checked = true;
          depDialog({ title: 'Turning off ' + BY[id].name + ' also turns off other modules', body: 'These modules need <b>' + BY[id].name + '</b> and would stop working: <b>' + names(dep) + '</b>. Nothing is deleted; their data comes back if you turn them on again.',
            ok: 'Turn off all ' + (dep.length + 1), onOk: function () { dep.concat([id]).forEach(function (x) { on.delete(x); }); finish(id, 'Also turned off: ' + names(dep) + '.'); } });
          return;
        }
        on.delete(id); finish(id);
      }
    }
    function finish(id, msg) { renderModules(el, opts); if (msg) toast(msg); if (opts.onChange) opts.onChange(on, id); }
  }

  function depDialog(o) {
    var d = document.getElementById('dep-dialog');
    if (!d) {
      d = document.createElement('div'); d.className = 'overlay'; d.id = 'dep-dialog'; d.setAttribute('role', 'alertdialog'); d.setAttribute('aria-modal', 'true');
      d.innerHTML = '<div class="modal"><div class="modal-h"><h2 id="dep-t"></h2></div><div class="modal-b"><p id="dep-b" class="muted"></p></div><div class="modal-f"><button class="btn outline" data-close>Cancel</button><button class="btn" id="dep-ok"></button></div></div>';
      document.body.appendChild(d);
    }
    d.querySelector('#dep-t').textContent = o.title; d.querySelector('#dep-b').innerHTML = o.body;
    var ok = d.querySelector('#dep-ok'); ok.textContent = o.ok;
    var fresh = ok.cloneNode(true); ok.replaceWith(fresh);
    fresh.addEventListener('click', function () { d.classList.remove('open'); o.onOk(); });
    d.classList.add('open'); fresh.focus();
  }

  var LIMITS = [
    { id: 'employees', name: 'Employees', unit: '' },
    { id: 'engineers', name: 'Engineers', unit: '' },
    { id: 'requests', name: 'Service requests per month', unit: '' },
    { id: 'products', name: 'Products', unit: '' },
    { id: 'storage', name: 'File storage', unit: 'GB' },
    { id: 'branches', name: 'Branches', unit: '' }
  ];

  window.MOD = { GROUPS: GROUPS, MODULES: M, BY: BY, ALL: ALL, PLANS: PLANS, LIMITS: LIMITS, render: renderModules, missing: missing, dependents: dependents, names: names };
})();
