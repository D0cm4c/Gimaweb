// ADW préfill v1.4 — content script (extension Firefox/Chrome) pour atelierduweb.be.
// Même logique que le bookmarklet (source : plugin ADW MEC API v0.6.1, module préfill).
(function () {
    // Extension : ne rien faire si l'URL n'a pas de paramètres adw_* (match pattern sans query string)
    if (!/[?&]adw_/.test(location.search)) { return; }

    var P = {
        prenom: ['adw_prenom', 'adw_firstname'],
        nom: ['adw_nom', 'adw_lastname', 'adw_name'],
        email: ['adw_email'],
        tel: ['adw_tel', 'adw_phone'],
        membre: ['adw_membre', 'adw_member_no', 'adw_member'],
        adresse: ['adw_adresse', 'adw_address'],
        code_postal: ['adw_code_postal', 'adw_postal_code', 'adw_zip'],
        date_naissance: ['adw_date_naissance', 'adw_birthdate', 'adw_dob'],
        genre: ['adw_genre', 'adw_gender'],
        statut: ['adw_statut', 'adw_status'],
        age: ['adw_age']
    };
    var q = new URLSearchParams(location.search);
    var data = {};
    var known = [];
    Object.keys(P).forEach(function (k) {
        P[k].forEach(function (a) {
            known.push(a);
            if (q.get(a) !== null && !data[k]) { data[k] = q.get(a); }
        });
    });
    q.forEach(function (v, k) {
        if (k.indexOf('adw_') === 0 && known.indexOf(k) === -1 && k.length > 4 && !data[k.slice(4)]) { data[k.slice(4)] = v; }
    });
    if (data.nom && data.prenom) { data.nom_complet = data.prenom + ' ' + data.nom; }
    else if (data.nom) { data.nom_complet = data.nom; }
    else if (data.prenom) { data.nom_complet = data.prenom; }
    if (!Object.keys(data).length) { alert('ADW préfill : aucun paramètre adw_* dans l\'URL'); return; }

    var SPECIAL = ['nom_complet', 'email', 'prenom', 'nom'];
    var EXTRA_LABELS = {
        tel: ['phone', 'telephone', 'gsm', 'mobile', 'portable'],
        membre: ['member'],
        adresse: ['address', 'rue', 'adresse postale'],
        code_postal: ['postal'],
        date_naissance: ['date de naissance', 'naissance', 'age'],
        genre: ['sexe', 'civilite'],
        statut: ['status', 'situation'],
        prenom: ['first name', 'firstname', 'given name'],
        nom: ['nom de famille', 'last name', 'lastname', 'surname', 'family name']
    };
    var FIELD_IDS = { membre: '26', date_naissance: '2', adresse: '3', code_postal: '4', tel: '5', genre: '6', statut: '7' };
    var filled = {};

    
    var MEC_MAP = {
        genre: { 'f': 'F', 'm': 'M', 'x': 'X' },
        statut: {
            'travailleur': 'Travailleur.se', 'interim': 'Interim', 'actiris': 'Actiris',
            'mutuelle': 'Mutuelle', 'cpas': 'CPAS', 'pensionne': 'Pensionné',
            'enfant': 'Enfant', 'etudiant': 'Etudiant'
        }
    };
    function mecValue(key, value) {
        var m = MEC_MAP[key];
        if (m) { var k = norm(value); if (m[k]) { return m[k]; } }
        return value;
    }


    function norm(s) { return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
    function wordMatch(text, pattern) {
        var p = norm(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp('(^|[^a-z])' + p).test(norm(text));
    }
    function fieldLabelText(field) {
        var holder = field.closest('li, label, .mec-book-reg-field, .mec-book-bfixed-field, p, div');
        if (!holder) { return ''; }
        var label = holder.querySelector('label');
        return (label ? label.textContent : '') || holder.textContent || '';
    }
    function patternsFor(key) { var p = EXTRA_LABELS[key] ? EXTRA_LABELS[key].slice() : []; p.push(key); return p; }
    function matchLabel(field, patterns) {
        var text = norm(field.name) + ' ' + norm(field.id) + ' ' + norm(field.placeholder) + ' ' + norm(fieldLabelText(field));
        for (var i = 0; i < patterns.length; i++) { if (wordMatch(text, patterns[i])) { return true; } }
        return false;
    }
    function fieldHolder(field) { return field.closest('li, .mec-book-reg-field, .mec-book-bfixed-field'); }
    function holderVisible(holder) { return !!holder && !!(holder.offsetWidth || holder.offsetHeight || holder.getClientRects().length); }
    function editable(field) {
        if (field.disabled || field.readOnly) { return false; }
        if (field.tagName === 'SELECT') { return field.selectedIndex <= 0 || !field.value; }
        if ((field.type !== 'radio' && field.type !== 'checkbox') && field.value && String(field.value).length) {
            
            var force = (data.email && isEmailField(field)) || (data.nom_complet && isNameField(field));
            if (!force || field.value === (data.email || data.nom_complet)) { return false; }
        }
        if (field.getAttribute('aria-disabled') === 'true') { return false; }
        if (!holderVisible(fieldHolder(field))) { return false; }
        return true;
    }
    function regFields() {
        var selector = '.mec-book-reg-field input, .mec-book-reg-field select, .mec-book-reg-field textarea,'
            + ' .mec-book-bfixed-field input, .mec-book-bfixed-field select, .mec-book-bfixed-field textarea,'
            + ' input[name$="][name]"], input[name$="][email]"], input[name*="][reg]["]';
        return Array.prototype.filter.call(document.querySelectorAll(selector), editable);
    }
    function optionMatches(value, text, optValue) {
        var v = norm(value), t = norm(text), ov = norm(optValue);
        if (!v) { return false; }
        if (t === v || ov === v) { return true; }
        if (v.length === 1 && (t.charAt(0) === v || ov.charAt(0) === v)) { return true; }
        if (t.indexOf(v) === 0 || (t && v.indexOf(t) === 0)) { return true; }
        return false;
    }
    function setValue(field, value) {
        if (field.tagName === 'SELECT') {
            for (var i = 0; i < field.options.length; i++) {
                if (optionMatches(value, field.options[i].textContent, field.options[i].value)) {
                    field.selectedIndex = i;
                    field.dispatchEvent(new Event('input', { bubbles: true }));
                    field.dispatchEvent(new Event('change', { bubbles: true }));
                    return true;
                }
            }
            return false;
        }
        if (field.type === 'radio' || field.type === 'checkbox') {
            var optLabel = field.closest('label');
            var text = optLabel ? optLabel.textContent : '';
            if (!optLabel && field.nextElementSibling) { text = field.nextElementSibling.textContent; }
            if (!field.checked && optionMatches(value, text, field.value)) {
                field.checked = true;
                field.dispatchEvent(new Event('input', { bubbles: true }));
                field.dispatchEvent(new Event('change', { bubbles: true }));
                return true;
            }
            return false;
        }
        if (field.type === 'hidden') { return false; }
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    }
    function fill(key, predicate) {
        if (!data[key]) { return; }
        var val = mecValue(key, data[key]);
        var fields = regFields();
        for (var i = 0; i < fields.length; i++) {
            if (predicate(fields[i]) && setValue(fields[i], val)) { filled[key] = true; return; }
        }
    }
    function isNameField(f) { return !!(f.closest && f.closest('.mec-book-reg-field-name')) || /\]\[name]$/.test(f.name || ''); }
    function isEmailField(f) { return !!(f.closest && f.closest('.mec-book-reg-field-mec_email, .mec-book-reg-field-email')) || /\]\[email]$/.test(f.name || ''); }

    
    function fillByFieldId(fid, val) {
        var els = document.querySelectorAll('[data-field-id="' + fid + '"]');
        for (var i = 0; i < els.length; i++) { if (fillElement(els[i], val)) { return true; } }
        var byName = regFields().filter(function (f) { return new RegExp('\\]\\[' + fid + '\\]').test(f.name || ''); });
        for (var j = 0; j < byName.length; j++) { if (fillElement(byName[j], val)) { return true; } }
        return false;
    }
    function fillElement(el, val) {
        if (!el) { return false; }
        if (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            return setValue(el, val);
        }
        
        var inner = el.querySelector('select, textarea, input:not([type="hidden"])');
        if (inner && setValue(inner, val)) { return true; }
        
        var hidden = el.querySelector('input[type="hidden"], input[name*="[reg]"]');
        var opts = el.querySelectorAll('li, a, span, label, option, [data-value]');
        for (var i = 0; i < opts.length; i++) {
            var ov = opts[i].getAttribute('data-value') || opts[i].value || '';
            if (optionMatches(val, opts[i].textContent, ov)) {
                if (hidden && hidden.type === 'hidden') {
                    hidden.value = ov || val;
                    hidden.dispatchEvent(new Event('input', { bubbles: true }));
                    hidden.dispatchEvent(new Event('change', { bubbles: true }));
                }
                opts[i].click();
                return true;
            }
        }
        return false;
    }
    function fillAll() {
        if (data.nom_complet) { fill('nom_complet', isNameField); }
        if (data.email) { fill('email', isEmailField); }
        Object.keys(data).forEach(function (key) {
            if (SPECIAL.indexOf(key) !== -1) { return; }
            if (FIELD_IDS[key]) {
                if (fillByFieldId(FIELD_IDS[key], mecValue(key, data[key]))) { filled[key] = true; return; }
            }
            fill(key, function (f) { return matchLabel(f, patternsFor(key)); });
        });
    }
    function containers() { return document.querySelectorAll('[id^="mec_booking"], .mec-booking'); }
    var attempts = 0;
    function tick() { fillAll(); if (++attempts >= 24) { return; } setTimeout(tick, 500); }
    function start() {
        if (typeof MutationObserver !== 'undefined') {
            var observer = new MutationObserver(function () { fillAll(); });
            containers().forEach(function (t) { observer.observe(t, { childList: true, subtree: true }); });
            observer.observe(document.body, { childList: true, subtree: true });
        }
        tick();
    }
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', start); } else { start(); }
    var restants = Object.keys(data).filter(function (k) { return SPECIAL.indexOf(k) === -1 && k !== 'prenom' && k !== 'nom' && !filled[k]; });
    ['6', '7'].forEach(function (fid) {
        document.querySelectorAll('[data-field-id="' + fid + '"]').forEach(function (el) {
            console.log('ADW html field ' + fid + ' :', el.outerHTML.slice(0, 500));
        });
    });
    console.log('ADW préfill v1.4 — remplis :', Object.keys(filled).join(', ') || 'aucun', '| non remplis :', restants.join(', ') || 'aucun');
    restants.forEach(function (k) {
        var cands = regFields().filter(function (f) { return matchLabel(f, patternsFor(k)); });
        console.log('ADW debug', k, 'valeur=', data[k], 'candidats=', cands.length, cands.slice(0, 3).map(function (f) {
            return f.tagName + ' name=' + f.name + ' holderId=' + (fieldHolder(f) && fieldHolder(f).getAttribute('data-field-id')) + (f.options ? ' opts=' + Array.prototype.map.call(f.options, function (o) { return o.value + ':' + o.textContent; }).join('|') : '');
        }));
    });

})();
