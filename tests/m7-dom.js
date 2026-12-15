// Test fonctionnel M7 : les pages en VRAI DOM (jsdom) — chaque page se charge sans erreur,
// et les interactions clés (bouton Importer XML de membres.html notamment) fonctionnent.
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { JSDOM, VirtualConsole } from 'jsdom';

const hash = crypto.createHash('sha256').update('chantier', 'utf8').digest('hex');
fs.rmSync('data-tests', { recursive: true, force: true });

import http from 'http';
const FLUX = [{ id: 301, title: { rendered: 'Secret de mot de passe solide' }, link: 'https://atelierduweb.be/formation/motdepasse/',
    excerpt: { rendered: '<p>⏳ Durée : 1 Matinée 📅 Dates : Le 15 février 2027 ⏰ Horaires : De 9h30 à 12h30</p>' }, mec_category: [22, 11] }];
FLUX.push({ id: 305, title: { rendered: 'Trucs et astuces : boîte mail &amp; spam &#8211; bien gérer' }, link: 'https://atelierduweb.be/formation/trucs-mail/',
    excerpt: { rendered: '<p>⏳ Durée : 1 Après-midi 📅 Dates : Le 20 septembre 2027 ⏰ Horaires : De 13h30 à 16h30</p>' }, mec_category: [22, 12] });
FLUX.push({ id: 307, title: { rendered: 'Formation découverte de l’informatique' }, link: 'https://atelierduweb.be/formation/decouverte/',
    excerpt: { rendered: '<p>⏳ Durée : 2 Matinées 📅 Dates : Le 3 octobre 2027 ⏰ Horaires : De 9h30 à 12h30</p>' }, mec_category: [22, 13] });
FLUX.push({ id: 309, title: { rendered: 'Formation passee de janvier' }, link: 'https://atelierduweb.be/formation/passee/',
    excerpt: { rendered: '<p>\u23f3 Dur\u00e9e : 1 Matin\u00e9e \uD83D\uDCC5 Dates : Le 5 janvier 2026 \u23f0 Horaires : De 9h30 \u00e0 12h30</p>' }, mec_category: [22] });
FLUX.push({ id: 302, title: { rendered: 'Fermeture annuelle de l\u2019Atelier' }, link: 'https://atelierduweb.be/fermeture/',
    excerpt: { rendered: '<p>\u23f3 Dur\u00e9e : 1 Jour \uD83D\uDCC5 Dates : Le 17 ao\u00fbt 2027 \u23f0 Horaires : De 9h00 \u00e0 18h00 \u2014 l\u2019Atelier ferme ses portes du 14 au 17 ao\u00fbt 2027 inclus</p>' }, mec_category: [10] });

const mock = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/wp-json/wp/v2/mec-events')) res.end(JSON.stringify(FLUX));
    else if (req.url.startsWith('/wp-json/wp/v2/mec_category')) res.end(JSON.stringify([{ id: 9, name: 'Internet & s\u00e9curit\u00e9' }, { id: 10, name: 'Fermeture' }, { id: 11, name: 'Utilisation d\u2019une tablette ou d\u2019un smartphone' }, { id: 12, name: 'Truc et astuces' }, { id: 13, name: 'Formations' }, { id: 22, name: 'Ateliers' }, { id: 23, name: 'Ev\u00e8nement' }]));
    else if (req.url.startsWith('/plugin-labels')) res.end(JSON.stringify({
        '301': { labels: [], location: 'GS - Atelier du web', organizer: 'Nadia Franchi' },
        '307': { labels: [], location: 'PS - Atelier du web' }
    }));
    else if (req.method === 'PROPFIND' && req.url === '/remote.php/dav/calendars/adw/') {
        // v1.6.0 : découverte CalDAV (1 calendrier « Locations »)
        res.statusCode = 207;
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.end(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:response><D:href>/remote.php/dav/calendars/adw/</D:href><D:propstat><D:prop><D:displayname>adw</D:displayname><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response><D:response><D:href>/remote.php/dav/calendars/adw/locations/</D:href><D:propstat><D:prop><D:displayname>Locations</D:displayname><D:resourcetype><D:collection/><C:calendar/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`);
    } else if (req.method === 'REPORT' && req.url.startsWith('/remote.php/dav/calendars/adw/')) {
        // v1.6.0 : un événement « location » (Grande salle, 10 juin 2027 matin)
        res.statusCode = 207;
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.end(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:response><D:href>/remote.php/dav/calendars/adw/locations/dom-001.ics</D:href><D:propstat><D:prop><D:getetag>"e1"</D:getetag><C:calendar-data><![CDATA[BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//GimawebTest//FR
BEGIN:VEVENT
UID:dom-001@nextcloud
SUMMARY:Location DOM test
DTSTART;TZID=Europe/Brussels:20270610T093000
DTEND;TZID=Europe/Brussels:20270610T123000
LOCATION:Grande salle
ORGANIZER;CN=Jean Dupont:mailto:jean@asbl.example
STATUS:CONFIRMED
END:VEVENT
END:VCALENDAR]]></C:calendar-data></D:prop></D:propstat></D:response></D:multistatus>`);
    } else { res.statusCode = 404; res.end('{}'); }
});
await new Promise((r) => mock.listen(32993, '127.0.0.1', r));

const srv = spawn('node', ['server/serveur.js'], {
    env: { ...process.env, DB_PATH: 'data-tests/gimaweb-m7-dom.db', PORT: '32136', ADMIN_HASH_SHA256: hash,
        WP_BASE: 'http://127.0.0.1:32993/wp-json/wp/v2', ADW_LABELS_URL: 'http://127.0.0.1:32993/plugin-labels' },
    stdio: ['ignore', 'pipe', 'pipe']
});
let erreursServeur = '';
srv.stderr.on('data', (d) => { erreursServeur += d; });
for (let i = 0; i < 50; i++) {
    try { const r = await fetch('http://127.0.0.1:32136/api/sante'); if (r.ok) break; } catch { await new Promise(r => setTimeout(r, 100)); }
}

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`\u2705 ${label}`); } else { console.log(`\u274c ${label}`, extra ?? ''); } };

const origine = 'http://127.0.0.1:32136';
const etatCookies = { value: '', url: '' };

// Chargement d'une page : JS exécuté, fetch/git vers le serveur, erreurs page collectées
async function chargerPage(page) {
    const html = await (await fetch(`${origine}/${page}`)).text();
    const errors = [];
    const navigations = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', (e) => {
        if (String(e && e.message || '').includes('navigation')) navigations.push(String(e.message));
        else errors.push('jsdomError: ' + (e && e.message));
    });
    const dom = new JSDOM(html, {
        url: `${origine}/${page}`,
        runScripts: 'outside-only',
        pretendToBeVisual: true,
        virtualConsole: vc
    });
    const { window } = dom;
    // Cookie jar partagé : le fetch de la page se comporte comme un navigateur (session admin)
    etatCookies.url = `${origine}/${page}`;
    const alertes = [];
    window.alert = (m) => { alertes.push(String(m)); };
    window.confirm = () => true;
    window.fetch = (u, o) => {
        const url = new URL(String(u), `${origine}/`).href;
        const entetes = { ...((o && o.headers) || {}) };
        if (etatCookies.value) entetes.Cookie = etatCookies.value;
        o = { ...(o || {}), headers: entetes };
        return fetch(url, o).then((rep) => {
            const sc = rep.headers.get('set-cookie');
            if (sc) etatCookies.value = sc.split(';')[0];
            return rep;
        });
    };
    window.console.error = (...a) => errors.push('console.error: ' + a.map(String).join(' '));
    window.addEventListener('error', (e) => errors.push('error event: ' + (e.error && e.error.stack || e.message)));
    // APIs navigateur que jsdom ne fournit pas
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener: () => {}, removeListener: () => {} }));
    if (!window.URL.createObjectURL) window.URL.createObjectURL = () => 'blob:fake';
    window.HTMLAnchorElement.prototype.click = function () { if (this.href) window.location.href = this.href; }; // liens jouables

    const scripts = [...window.document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src'));
    for (const src of scripts) {
        const code = await (await fetch(new URL(src, `${origine}/`).href)).text();
        try {
            dom.window.eval(code);
        } catch (e) {
            errors.push(`script ${src}: ${e.message}`);
        }
    }
    // laisse tourner les promesses d'init
    await new Promise((r) => setTimeout(r, 700));
    return { dom, window, errors, scripts, alertes, navigations };
}

const PAGES = ['index.html', 'membres.html', 'formations.html', 'formation.html', 'membre.html', 'salles.html',
    'locations.html', 'location.html',
    'tickets.html', 'ticket.html', 'stats.html', 'notifications.html', 'suggestions.html', 'parametres.html'];

// ---- 1) Chaque page se charge sans erreur JS ----
const etats = {};
for (const p of PAGES) {
    const { errors, scripts } = await chargerPage(p);
    etats[p] = errors;
    verifie(`${p} charge sans erreur JS (scripts: ${scripts.length})`, errors.length === 0, errors.join(' | '));
}

// ---- 1bis) La sidebar affiche le nom et la version (au-dessus du lien atelierduweb.be) ----
{
    const { dom: d2, window: w2 } = await chargerPage('membres.html');
    const v = w2.document.getElementById('adwVersion');
    const footer = v && v.parentElement;
    const lien = footer && footer.querySelector('a.side-external');
    const ordre = footer && [...footer.children].indexOf(v) < [...footer.children].indexOf(lien);
    verifie('sidebar : bloc version présent avant le lien atelierduweb.be', Boolean(v && lien && ordre), v && v.textContent);
    verifie('sidebar : « Gimaweb v1.6.22 » affiché depuis /api/sante', v && v.textContent === 'Gimaweb v1.6.22', v && v.textContent);
    const sn2 = w2.document.getElementById('sideSubnav');
    verifie('sidebar : sous-menu d’ancres MASQUÉ hors de Paramètres (membres.html)', Boolean(sn2 && sn2.hidden && sn2.children.length === 0));
}

// ---- 1ter) membre.html?id=… avec un VRAI membre : la fiche se rend sans erreur
// (bug production v1.2.3 : listFormationTitlesDistinct() promesse non attendue → « allFormations.map is not a function »)
{
    const co = await fetch(`${origine}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
    const ck = (co.headers.get('set-cookie') || '').split(';')[0];
    const cree = await (await fetch(`${origine}/api/membres`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ck },
        body: JSON.stringify({ first_name: 'Domi', last_name: 'Niqueur', subscription: 'none', start_date: '2027-01-05', end_date: '2027-02-05' })
    })).json();
    const { errors: erreursFiche, window: wf, alertes: alertesFiche } = await chargerPage(`membre.html?id=${encodeURIComponent(cree.id)}`);
    await new Promise((r) => setTimeout(r, 500));
    const selecteur = wf.document.getElementById('interestPick');
    verifie('membre.html?id : fiche rendue sans erreur (intérêts inclus)', erreursFiche.length === 0, erreursFiche.join(' | '));
    verifie('membre.html?id : sélecteur de formations présent (allFormations résolu)', Boolean(selecteur), selecteur && selecteur.tagName);
    const delBtn = wf.document.getElementById('deleteMemberBtn');
    const wrapp = delBtn && delBtn.closest('.detail-head-actions');
    verifie('membre.html?id : boutons groupés sous l’identité (.detail-head-actions, 4)', Boolean(wrapp) && wrapp.querySelectorAll('button').length === 4, wrapp && wrapp.querySelectorAll('button').length);
    wf.document.getElementById('renewSubBtn').click();
    await new Promise((r) => setTimeout(r, 900));
    verifie('membre.html?id : clic « Renouveler l’abo » fonctionne (alerte de confirmation)', alertesFiche.some((m) => m.includes('Abonnement renouvel')), alertesFiche.join(' | '));
}

// ---- 1quater) formations.html : cartes cliquables (fiche) + bouton Réserver (sélecteur membre)
{
    const { errors: erreursF, window: wf, navigations } = await chargerPage('formations.html');
    await new Promise((r) => setTimeout(r, 1500));
    const carte = wf.document.querySelector('.f-card.f-card-link');
    verifie('formations.html : au moins une carte formation rendue', Boolean(carte));
    if (carte) {
        navigations.length = 0;
        carte.click();
        await new Promise((r) => setTimeout(r, 400));
        verifie('formations.html : clic carte → navigation vers formation.html?id', navigations.length > 0, navigations.join(' | '));
    }
    const book = wf.document.querySelector('.bk-open');
    if (book) {
        book.click();
        await new Promise((r) => setTimeout(r, 500));
        const modale = wf.document.querySelector('#bookingSearchInput');
        verifie('formations.html : bouton Réserver → sélecteur de membre ouvert', Boolean(modale) && modale.closest('.modal-overlay') && !modale.closest('.modal-overlay').hidden);
    } else {
        verifie('formations.html : bouton Réserver présent (bk-open)', false, 'aucun .bk-open');
    }
    verifie('formations.html charge sans erreur JS', erreursF.length === 0, erreursF.join(' | '));
    // Filtres : recherche + période (régression v1.2.5 — listeners perdus à la migration)
    const avant = wf.document.querySelectorAll('.f-card.f-card-link').length;
    const si = wf.document.getElementById('searchInput');
    si.value = 'zzzz-inexistant';
    si.dispatchEvent(new wf.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const apresRecherche = wf.document.querySelectorAll('.f-card.f-card-link').length;
    verifie('formations.html : la recherche filtre les cartes', apresRecherche === 0 && avant > 0, avant + ' -> ' + apresRecherche);
    si.value = '';
    si.dispatchEvent(new wf.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const btnToutes = wf.document.querySelector('[data-period="all"]');
    const navigations2 = navigations; // réutilise le même collecteur
    btnToutes.click();
    await new Promise((r) => setTimeout(r, 300));
    verifie('formations.html : bascule période « Toutes » fonctionnelle (bouton actif)', btnToutes.classList.contains('active'));
    si.value = 'mot de passe';
    si.dispatchEvent(new wf.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    verifie('formations.html : recherche à nouveau trouvée', wf.document.querySelectorAll('.f-card.f-card-link').length >= 1);
    // Modale « Inscriptions du site » : ouverture par clic réel + fermeture par clic-fond
    wf.document.getElementById('bookingsBtn').click();
    await new Promise((r) => setTimeout(r, 600));
    const bm = wf.document.getElementById('bookingsModal');
    verifie('formations.html : modale Inscriptions du site ouverte par clic', Boolean(bm) && !bm.hidden);
    // v1.6.9 : bouton « 🔄 Tirer les réservations du site » dans la modale 📥 (pull server-to-server)
    const pullBtn = wf.document.getElementById('bookingsPullBtn');
    verifie('modale 📥 : bouton « Tirer les réservations du site » présent', Boolean(pullBtn));
    if (pullBtn) {
        // le pull exige la session admin : on la pose dans le cookie jar partagé avant le clic
        const coP = await fetch(`${origine}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
        etatCookies.value = (coP.headers.get('set-cookie') || '').split(';')[0];
        pullBtn.click();
        await new Promise((r) => setTimeout(r, 900));
        const st = wf.document.getElementById('bookingsPullStatus');
        // m7-dom : secret non posé (503) ou mock WP sans endpoint (502) → message ⚠️ explicite
        verifie('clic 🔄 → POST /api/bookings/sync-pull appelé (session OK), statut ⚠️ affiché (503/502)', Boolean(st) && st.textContent.includes('⚠️') && /Secret|Pull WP/.test(st.textContent), st && st.textContent);
    }
    bm.click(); // clic sur le fond (overlay)
    await new Promise((r) => setTimeout(r, 200));
    verifie('formations.html : fermeture par clic sur le fond', bm.hidden === true);
}

// ---- 1sexties) formations.html : bouton « 🔄 Actualiser » (v1.5.16 — listener perdu à la migration M5)
{
    const { errors: erreursR, window: wr } = await chargerPage('formations.html');
    await new Promise((r) => setTimeout(r, 1200));
    const btn = wr.document.getElementById('refreshBtn');
    verifie('formations.html : bouton Actualiser présent', Boolean(btn));
    btn.click();
    await new Promise((r) => setTimeout(r, 2500));
    verifie('formations.html : clic Actualiser ← sync serveur sans erreur JS', erreursR.length === 0, erreursR.join(' | '));
    verifie('formations.html : bouton ré-activé avec son libellé après sync', !btn.disabled && /Actualiser/.test(btn.textContent), btn.textContent);
    // la sync du serveur est matérialisée par une notification (celle de la sync OU celle du bouton)
    const notifs = await (await fetch(`${origine}/api/notifications?limite=20`, { headers: { ...(etatCookies.value ? { Cookie: etatCookies.value } : {}) } })).json();
    verifie('formations.html : clic Actualiser ← notification de synchro côté serveur',
        (notifs || []).some((n) => /Actualisation|synchronis/i.test(n.message || '')), (notifs || []).slice(0, 3).map((n) => n.message));
}

// ---- 1quinquies) tickets.html : modale « Signaler un incident » ouvre/ferme ----
{
    const { window: wt } = await chargerPage('tickets.html');
    await new Promise((r) => setTimeout(r, 400));
    const tm = wt.document.getElementById('ticketModal');
    wt.document.getElementById('newTicketBtn').click();
    await new Promise((r) => setTimeout(r, 200));
    const ouvert = tm && !tm.hidden;
    verifie('tickets.html : clic « Signaler un incident » ouvre la modale', ouvert);
    wt.document.getElementById('tkTitle').value = 'Reservation test M10';
    wt.document.getElementById('tkSave').click();
    await new Promise((r) => setTimeout(r, 800));
    verifie('tickets.html : soumission du ticket ferme la modale', tm.hidden === true);
    const surServeur = await (await fetch(`${origine}/api/tickets`)).json();
    verifie('tickets.html : le ticket créé est en base', surServeur.some((t) => t.title === 'Reservation test M10'), surServeur.length);
}

// ---- 1sexies) formation.html?id=<vraie formation> : la fiche se rend sans erreur
// (bug v1.3.1 : loadMecLabels is not defined — appel fantôme d'une fonction supprimée à la migration)
{
    const { errors: erreursFo, window: wfo, navigations: navFo } = await chargerPage('formation.html?id=301');
    await new Promise((r) => setTimeout(r, 1200));
    const titre = wfo.document.getElementById('pageTitle');
    verifie('formation.html?id : fiche rendue sans erreur', erreursFo.length === 0 && Boolean(titre), erreursFo.join(' | '));
    // Bouton Réserver sur le site (v1.4.2 : booking.js manquait sur cette page)
    const book = wfo.document.getElementById('bookBtn');
    verifie('formation.html : bouton Réserver présent', Boolean(book));
    if (book) {
        book.click();
        await new Promise((r) => setTimeout(r, 400));
        const modaleB = wfo.document.querySelector('#bookingSearchInput');
        verifie('formation.html : clic Réserver → sélecteur de membre ouvert', Boolean(modaleB) && modaleB.closest('.modal-overlay') && !modaleB.closest('.modal-overlay').hidden);
    }
}

// ---- 1sexies-bis) v1.6.17 : modale « d\u00e9tails » de formation.html → bouton « \u2716 Supprimer la r\u00e9servation » ----
{
    const H = { 'Content-Type': 'application/json', Cookie: etatCookies.value };
    const membre = await (await fetch(`${origine}/api/membres`, { method: 'POST', headers: H, body: JSON.stringify({ first_name: 'Test', last_name: 'Resa', subscription: 'none', start_date: '2026-12-01' }) })).json();
    const f301 = await (await fetch(`${origine}/api/formations/301`)).json();
    await fetch(`${origine}/api/formations/${f301.id}/inscrits`, { method: 'POST', headers: H, body: JSON.stringify({ member_id: membre.id }) });
    let inscrits = await (await fetch(`${origine}/api/formations/${f301.id}/inscrits`)).json();
    verifie('formation.html : 1 inscrit pos\u00e9 pour le test', Array.isArray(inscrits) && inscrits.length === 1, inscrits && inscrits.length);
    const { window: wfo2, errors: errFo2 } = await chargerPage('formation.html?id=301');
    await new Promise((r) => setTimeout(r, 1500));
    const ligne = wfo2.document.querySelector('.fm-line[data-fm-mid="' + membre.id + '"]');
    verifie('formation.html : ligne inscrit rendue + bouton inline \u2716 Retirer pr\u00e9sent', Boolean(ligne) && Boolean(ligne.querySelector('.fm-remove')), errFo2.join('|'));
    ligne.querySelector('[data-preview-mid]').click();
    await new Promise((r) => setTimeout(r, 900));
    const modale = wfo2.document.getElementById('memberPreviewModal');
    const rmBtn = wfo2.document.getElementById('memberPreviewRemoveBtn');
    verifie('modale d\u00e9tails ouverte, bouton \u00ab Supprimer la r\u00e9servation \u00bb VISIBLE (membre inscrit)', modale && !modale.hidden && rmBtn && !rmBtn.hidden);
    rmBtn.click(); // window.confirm = () => true dans le harnais
    await new Promise((r) => setTimeout(r, 900));
    inscrits = await (await fetch(`${origine}/api/formations/${f301.id}/inscrits`)).json();
    verifie('clic \u00ab Supprimer la r\u00e9servation \u00bb \u2192 DELETE /inscrits, plus aucun inscrit (fiche membre conserv\u00e9e)', Array.isArray(inscrits) && inscrits.length === 0, inscrits && inscrits.length);
    const membreApres = await (await fetch(`${origine}/api/membres/${membre.id}`)).json();
    verifie('la fiche membre existe toujours apr\u00e8s suppression de la r\u00e9servation', membreApres && membreApres.id === membre.id);
}

// ---- 1septies) fermetures (v1.4.0) : exclusion de la page formations + carte dashboard ----
{
    const flotF = await (await fetch(`${origine}/api/agregats/flot`)).json();
    verifie('flot : prochaine_fermeture d\u00e9tect\u00e9e (du 14 ao\u00fbt)', flotF.prochaine_fermeture && flotF.prochaine_fermeture.date === '2027-08-14', flotF.prochaine_fermeture);
    verifie('flot : date_fin de fermeture (17 ao\u00fbt, plage du\u00bb au \u00bb pars\u00e9e)', flotF.prochaine_fermeture && flotF.prochaine_fermeture.date_fin === '2027-08-17', flotF.prochaine_fermeture);

    const { window: wff } = await chargerPage('formations.html');
    await new Promise((r) => setTimeout(r, 1500));
    const cartes = [...wff.document.querySelectorAll('.f-card-title')].map((t) => t.textContent);
    verifie('formations.html : la fermeture N\u2019appara\u00eet pas dans la liste', !cartes.some((t) => t.indexOf('Fermeture') !== -1), cartes.join(' | '));
    verifie('formations.html : la formation normale reste visible', cartes.some((t) => t.indexOf('Secret') !== -1), cartes.join(' | '));
    const selCat = [...wff.document.getElementById('catSelect').options].map((o) => o.textContent);
    verifie('formations.html : filtre cat\u00e9gorie sans \u00ab Fermeture \u00bb', !selCat.some((c) => c.toLowerCase().indexOf('fermeture') !== -1), selCat.join(','));

    const { window: wd } = await chargerPage('index.html');
    await new Promise((r) => setTimeout(r, 900));
    const fem = wd.document.getElementById('nextClosure');
    verifie('dashboard : carte \u00ab Prochaine fermeture \u00bb visible avec la date', Boolean(fem) && !fem.hidden && fem.textContent.indexOf(' ao\u00fbt') !== -1 && fem.textContent.indexOf('17 ao\u00fbt') !== -1 , fem && fem.textContent.slice(0, 120));
    verifie('dashboard : lien vers l\\u2019\\u00e9v\\u00e9nement du site dans la carte fermeture', fem && fem.querySelector('a[href*="atelierduweb.be/fermeture/"]') !== null);
    verifie('dashboard : la carte est AU-DESSUS de l\u2019agenda du jour', wd.document.getElementById('nextClosure').compareDocumentPosition(wd.document.getElementById('todayAgenda')) & wd.Node.DOCUMENT_POSITION_FOLLOWING);
    // v1.4.3 : les fermetures n'ont pas besoin de salle — hors planning et hors liste sans-salle
    const sansSalle = await (await fetch(`${origine}/api/formations/sans-salle`)).json();
    verifie('sans-salle : la fermeture n\u2019appara\u00eet pas', !sansSalle.some((f) => (f.title || '').indexOf('Fermeture') !== -1), sansSalle.length);
    const planFer = await (await fetch(`${origine}/api/salles/planning?mois=2027-08`)).json();
    verifie('planning salles : la fermeture n\u2019appara\u00eet pas', !planFer.some((l) => (l.title || '').indexOf('Fermeture') !== -1), planFer.length);

    const fav = await (await fetch(`${origine}/assets/icons/icon-192.png`));
    const favIco = await (await fetch(`${origine}/assets/icons/favicon.ico`));
    verifie('favicon servi (200)', fav.status === 200, fav.status);
    verifie('favicon.ico servi (200)', favIco.status === 200, favIco.status);
    const idxHtml = await (await fetch(`${origine}/index.html`)).text();
    verifie('page : <link rel=\"icon\"> pr\u00e9sent', idxHtml.includes('rel="icon"'));
}

// ---- 1octies) dashboard : moteur de recherche de la modale « Pointer une visite »
// (bug v1.4.4 : displayCheckinResults inexistant — chaque frappe levait une ReferenceError silencieuse)
{
    const { errors: erreursD, window: wdash, alertes: alD } = await chargerPage('index.html');
    await new Promise((r) => setTimeout(r, 900));
    wdash.document.getElementById('quickCheckinBtn')?.click();
    await new Promise((r) => setTimeout(r, 600));
    const modaleOuverte = wdash.document.getElementById('checkinModal');
    verifie('dashboard : modale Pointer une visite ouverte', Boolean(modaleOuverte) && !modaleOuverte.hidden);
    const cs = wdash.document.getElementById('checkinSearch');
    verifie('dashboard : liste initiale affichée (sans recherche)', wdash.document.querySelectorAll('#checkinResults li.checkin-item').length >= 1);
    cs.value = 'zzzz-existe-pas';
    cs.dispatchEvent(new wdash.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 600));
    verifie('dashboard : recherche pointage filtre (« aucun membre trouvé »)', wdash.document.getElementById('checkinResults').textContent.indexOf('Aucun membre trouv') !== -1, wdash.document.getElementById('checkinResults').textContent.slice(0, 60));
    cs.value = 'niqueur';
    cs.dispatchEvent(new wdash.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 600));
    verifie('dashboard : recherche pointage retrouve le membre', wdash.document.querySelectorAll('#checkinResults li.checkin-item').length >= 1);
    verifie('dashboard : aucune erreur JS pendant la recherche', erreursD.length === 0, erreursD.join(' | '));
}

// ---- 1undecies) v1.5.16 — héro dashboard : « Renouveler un abo » (modale recherche membre → fiche) + « Ajouter un membre » (membres.html#add)
{
    const { errors: erreursH, window: whero, navigations: navH } = await chargerPage('index.html');
    await new Promise((r) => setTimeout(r, 900));
    const btnsHero = [...whero.document.querySelectorAll('.hero-actions .btn')].map((b) => (b.textContent || '').trim());
    const liensHero = [...whero.document.querySelectorAll('.hero-actions a')].map((a) => a.getAttribute('href') || '');
    verifie('dashboard hero : « Renouveler un abo » présent', btnsHero.some((t) => t.indexOf('Renouveler un abo') !== -1), btnsHero.join(' | '));
    verifie('dashboard hero : « Ajouter un membre » pointe vers membres.html#add', liensHero.some((h) => h === 'membres.html#add'), liensHero.join(' | '));
    verifie('dashboard hero : « Gérer les membres » et le lien atelierduweb.be sont retirés',
        !btnsHero.some((t) => t.indexOf('Gérer les membres') !== -1) && !liensHero.some((h) => h.indexOf('atelierduweb.be') !== -1), btnsHero.join(' | ') + ' / ' + liensHero.join(' | '));
    const lead = whero.document.querySelector('.hero-home .hero-lead');
    verifie('dashboard hero : classe hero-home + texte d\'accueil', Boolean(lead) && lead.textContent.indexOf('Bienvenue') !== -1, lead && lead.textContent.slice(0, 60));

    whero.document.getElementById('quickRenewBtn')?.click();
    await new Promise((r) => setTimeout(r, 600));
    const modaleRenew = whero.document.getElementById('renewModal');
    verifie('dashboard : modale « Renouveler un abo » ouverte au clic du héro', Boolean(modaleRenew) && !modaleRenew.hidden);
    verifie('dashboard : liste initiale affichée dans la modale renew', whero.document.querySelectorAll('#renewResults li.checkin-item').length >= 1);
    const rs = whero.document.getElementById('renewSearch');
    rs.value = 'niqueur';
    rs.dispatchEvent(new whero.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 600));
    const items = [...whero.document.querySelectorAll('#renewResults li.checkin-item')];
    verifie('dashboard : recherche renew retrouve le membre (avec badge abo)', items.length >= 1 && items[0].textContent.indexOf('Domi') !== -1, whero.document.getElementById('renewResults').textContent.slice(0, 80));
    if (items.length) {
        navH.length = 0;
        items[0].click();
        await new Promise((r) => setTimeout(r, 300));
        verifie('dashboard : sélection d\'un membre → navigation vers membres.html#renew=<id> (modale « Renouveler un abo »)', navH.length > 0, navH.join(' | '));
    }
    verifie('dashboard : aucune erreur JS (héro + modale renew)', erreursH.length === 0, erreursH.join(' | '));

    // deep links membres.html : #add ouvre « Ajouter un membre », #member=<id> ouvre la fiche (bouton Renouveler)
    const tous = await (await fetch(`${origine}/api/membres`)).json();
    const niqueur = (tous || []).find((m) => (m.last_name || '').toLowerCase().includes('niqueur'));
    const { errors: erreursAdd, window: wadd } = await chargerPage('membres.html#add');
    await new Promise((r) => setTimeout(r, 600));
    const modAdd = wadd.document.getElementById('memberModal');
    verifie('membres.html#add : la modale « Ajouter un membre » s\'ouvre directement', Boolean(modAdd) && !modAdd.hidden && wadd.document.getElementById('modalTitle').textContent === 'Ajouter un membre', wadd.document.getElementById('modalTitle') && wadd.document.getElementById('modalTitle').textContent);
    verifie('membres.html#add : aucune erreur JS', erreursAdd.length === 0, erreursAdd.join(' | '));
    if (niqueur) {
        const { errors: erreursFiche, window: wfiche } = await chargerPage(`membres.html#member=${encodeURIComponent(niqueur.id)}`);
        await new Promise((r) => setTimeout(r, 900));
        const modFiche = wfiche.document.getElementById('detailModal');
        verifie('membres.html#member=<id> : la fiche du membre s\'ouvre (bouton « Renouveler l\'abo » dispo)', Boolean(modFiche) && !modFiche.hidden && wfiche.document.getElementById('detailTitle').textContent.indexOf('Fiche de') === 0 && Boolean(wfiche.document.getElementById('detailRenewBtn')), wfiche.document.getElementById('detailTitle') && wfiche.document.getElementById('detailTitle').textContent);
        verifie('membres.html#member=<id> : aucune erreur JS', erreursFiche.length === 0, erreursFiche.join(' | '));
        // v1.5.18 : le bouton « Renouveler l'abo » de la fiche ouvre la modale unifiée #renewAboModal
        wfiche.document.getElementById('detailRenewBtn').click();
        await new Promise((r) => setTimeout(r, 700));
        verifie('membres.html : fiche « Renouveler l\'abo » → modale #renewAboModal ouverte (flux unifié, fiche fermée)',
            !wfiche.document.getElementById('renewAboModal').hidden && wfiche.document.getElementById('detailModal').hidden === true,
            'renewAbo hidden=' + wfiche.document.getElementById('renewAboModal').hidden + ' / detail hidden=' + wfiche.document.getElementById('detailModal').hidden);
        verifie('membres.html : modale renew ouverte depuis la fiche pré-remplie (membre Domi)', wfiche.document.getElementById('renewAboWho').textContent.indexOf('Domi') !== -1, wfiche.document.getElementById('renewAboWho').textContent);
        // v1.5.18 : la modale d'édition (#edit=) applique la MÊME règle de dates (aboEndDate partagée)
        const { errors: erreursEdit, window: wedit } = await chargerPage(`membres.html#edit=${encodeURIComponent(niqueur.id)}`);
        await new Promise((r) => setTimeout(r, 900));
        const st = wedit.document.getElementById('startDate');
        const en = wedit.document.getElementById('endDate');
        st.value = '2027-06-15';
        st.dispatchEvent(new wedit.Event('change', { bubbles: true }));
        wedit.document.getElementById('subYearly').click();
        await new Promise((r) => setTimeout(r, 300));
        verifie('membres.html#edit= : « Annuel » → fin = début + 1 an EXACT (2028-06-15) — même règle que la modale renew (décision 1b)', en.value === '2028-06-15', en.value);
        verifie('membres.html#edit= : aucune erreur JS', erreursEdit.length === 0, erreursEdit.join(' | '));
    }

// ---- 1duodecies) v1.5.26 — membres.html : filtre « ⏳ Attente » (liste(s) d'attente, toutes formations)
{
    // un membre sur une liste d'attente (formation au titre libre), les autres non
    const ck = etatCookies.value;
    const tous2 = await (await fetch(`${origine}/api/membres`)).json();
    const cible = (tous2 || []).find((m) => (m.last_name || '').toLowerCase().includes('niqueur')) || (tous2 || [])[0];
    const poseAttente = await fetch(`${origine}/api/listes-attente`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ck },
        body: JSON.stringify({ member_id: cible.id, formation_title: 'Test filtre attente v1.5.26' })
    });
    verifie('attente : pose sur liste d\u2019attente acceptée (titre libre)', poseAttente.status === 201 || poseAttente.status === 200, poseAttente.status);
    const apresPose = await (await fetch(`${origine}/api/membres`)).json();
    const cibleApres = (apresPose || []).find((m) => m.id === cible.id);
    verifie('attente : GET /api/membres expose attente_count (>= 1 pour la cible)',
        cibleApres && Number(cibleApres.attente_count) >= 1, cibleApres && cibleApres.attente_count);
    const autres = (apresPose || []).filter((m) => m.id !== cible.id);
    verifie('attente : les membres hors liste restent à 0 (ou absence)', autres.every((m) => !m.attente_count || Number(m.attente_count) === 0));
    // DOM : clic réel sur le bouton filtre → seuls les membres en attente s\u2019affichent
    const { errors: erreursAtt, window: watt } = await chargerPage('membres.html');
    await new Promise((r) => setTimeout(r, 900));
    const btnAttente = watt.document.querySelector('[data-filter="waitlist"]');
    verifie('membres.html : bouton filtre « Attente » présent', Boolean(btnAttente));
    const attendus = (apresPose || []).filter((m) => Number(m.attente_count) > 0).length;
    btnAttente.click();
    await new Promise((r) => setTimeout(r, 600));
    const cartes = watt.document.querySelectorAll('.member-card, .member-row');
    verifie('membres.html : filtre Attente → exactement les membres en attente (toutes formations confondues)',
        cartes.length === attendus && attendus >= 1, attendus + ' attendu(s) -> ' + cartes.length + ' affiché(s)');
    const nomsAffiches = [...cartes].map((c) => (c.textContent || '').toLowerCase());
    verifie('membres.html : filtre Attente ← la cible est listée', nomsAffiches.some((t) => t.includes('niqueur') || t.includes(String((cible.first_name || '')).toLowerCase())), nomsAffiches.join(' | ').slice(0, 120));
    verifie('membres.html : filtre Attente actif (bouton .active)', btnAttente.classList.contains('active'));
    verifie('membres.html : filtre Attente sans erreur JS', erreursAtt.length === 0, erreursAtt.join(' | '));
    watt.document.querySelector('[data-filter="all"]').click();
    await new Promise((r) => setTimeout(r, 400));
    verifie('membres.html : retour à « Tous » restaure la liste complète',
        watt.document.querySelectorAll('.member-card, .member-row').length === (apresPose || []).length);
}
}

// ---- 1douze) v1.5.17 — barre de filtres de membres.html : « Pointer une visite » + « Renouveler un abo » (pas de nouveau hero)
{
    const { errors: erreursHM, window: whm, navigations: navHM } = await chargerPage('membres.html');
    await new Promise((r) => setTimeout(r, 900));
    verifie('membres.html : PAS de nouveau hero — boutons dans la barre de filtres (.filters-head)',
        !whm.document.querySelector('main > .hero') &&
        Boolean(whm.document.querySelector('.filters-head #quickCheckinBtn')) &&
        Boolean(whm.document.querySelector('.filters-head #quickRenewBtn')) &&
        Boolean(whm.document.querySelector('.filters-head #addMemberBtn')),
        whm.document.querySelector('.filters-head') && whm.document.querySelector('.filters-head').textContent.slice(0, 80));
    const btnRenew = whm.document.getElementById('quickRenewBtn');
    verifie('membres.html : bouton « Renouveler un abo » présent', Boolean(btnRenew) && (btnRenew.textContent || '').indexOf('Renouveler un abo') !== -1, btnRenew && btnRenew.textContent);
    btnRenew.click();
    await new Promise((r) => setTimeout(r, 600));
    const modaleRenew = whm.document.getElementById('renewModal');
    verifie('membres.html : modale ouverte au clic du bouton « Renouveler un abo »', Boolean(modaleRenew) && !modaleRenew.hidden);
    verifie('membres.html : liste initiale affichée dans la modale renew', whm.document.querySelectorAll('#renewResults li.checkin-item').length >= 1);
    const rs = whm.document.getElementById('renewSearch');
    rs.value = 'niqueur';
    rs.dispatchEvent(new whm.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 600));
    const items = [...whm.document.querySelectorAll('#renewResults li.checkin-item')];
    verifie('membres.html : recherche renew retrouve le membre', items.length >= 1 && items[0].textContent.indexOf('Domi') !== -1, whm.document.getElementById('renewResults').textContent.slice(0, 80));
    if (items.length) {
        const mid = items[0].getAttribute('data-member-id');
        navHM.length = 0;
        items[0].click();
        await new Promise((r) => setTimeout(r, 900));
        const modAbo = whm.document.getElementById('renewAboModal');
        const avant = await (await fetch(`${origine}/api/membres/${encodeURIComponent(mid)}`)).json();
        const prev = await (await fetch(`${origine}/api/membres/${encodeURIComponent(mid)}/renouvellement`)).json();
        verifie('membres.html : clic membre → modale « Renouveler un abo » EN PLACE (pas la fiche, pas de navigation)',
            Boolean(modAbo) && !modAbo.hidden && whm.document.getElementById('renewAboWho').textContent.indexOf('Domi') !== -1
            && whm.document.getElementById('detailModal').hidden === true && navHM.length === 0,
            navHM.join(' | '));
        verifie('membres.html : modale abo pré-remplie (radio du membre + dates actuelles)',
            whm.document.getElementById('renewSubNone').checked === ((avant.subscription || 'none') === 'none')
            && whm.document.getElementById('renewAboStart').value === (avant.start_date || '')
            && whm.document.getElementById('renewAboEnd').value === (avant.end_date || ''),
            (avant.subscription || 'none') + ' | ' + whm.document.getElementById('renewAboStart').value + ' / ' + whm.document.getElementById('renewAboEnd').value);
        verifie('membres.html : modale picker fermée après sélection', modaleRenew.hidden === true);
        const btnAbo = whm.document.getElementById('renewAboBtn');
        verifie('membres.html : bouton « Renouveler l\'abo » présent dans la modale', Boolean(btnAbo));
        if (btnAbo) {
            btnAbo.click(); // 1er clic : aperçu (rien n'est écrit en base)
            await new Promise((r) => setTimeout(r, 700));
            verifie('membres.html : 1er clic → aperçu armé (« Confirmer », dates = preview API)',
                btnAbo.textContent.indexOf('Confirmer') !== -1
                && whm.document.getElementById('renewAboStart').value === prev.nouveau_debut
                && whm.document.getElementById('renewAboEnd').value === prev.nouvelle_fin,
                btnAbo.textContent + ' | ' + whm.document.getElementById('renewAboStart').value + ' / ' + whm.document.getElementById('renewAboEnd').value + ' vs ' + prev.nouveau_debut + ' / ' + prev.nouvelle_fin);
            btnAbo.click(); // 2e clic : confirmation
            await new Promise((r) => setTimeout(r, 1000));
            const apres = await (await fetch(`${origine}/api/membres/${encodeURIComponent(mid)}`)).json();
            verifie('membres.html : 2e clic → renouvellement appliqué en base (end_date = preview) + modale fermée',
                Boolean(apres) && apres.end_date === prev.nouvelle_fin && modAbo.hidden === true, apres && apres.end_date + ' vs ' + prev.nouvelle_fin);
        }
    }

    // deep link membres.html#renew=<id> : ouvre directement la modale « Renouveler un abo »
    {
        const tous3 = await (await fetch(`${origine}/api/membres`)).json();
        const nk = (tous3 || []).find((m) => (m.last_name || '').toLowerCase().includes('niqueur'));
        if (nk) {
            const { errors: erreursRA, window: wra } = await chargerPage(`membres.html#renew=${encodeURIComponent(nk.id)}`);
            await new Promise((r) => setTimeout(r, 900));
            const modRA = wra.document.getElementById('renewAboModal');
            verifie('membres.html#renew=<id> : la modale « Renouveler un abo » s\'ouvre directement (pré-remplie avec les dates du membre)',
                Boolean(modRA) && !modRA.hidden && wra.document.getElementById('renewAboWho').textContent.indexOf('Domi') !== -1
                && wra.document.getElementById('renewAboStart').value === (nk.start_date || ''),
                wra.document.getElementById('renewAboStart') && wra.document.getElementById('renewAboStart').value + ' vs ' + (nk.start_date || ''));
            // v1.5.18 : la formule recalcule TOUJOURS la date de fin (comme la modale d'édition) :
            // annuel = début + 1 an EXACT, mensuel = début + 1 mois EXACT, aucun = fin vidée (décision 1b)
            const rStart = wra.document.getElementById('renewAboStart');
            const rEnd = wra.document.getElementById('renewAboEnd');
            rStart.value = '2027-01-05';
            rStart.dispatchEvent(new wra.Event('change', { bubbles: true }));
            wra.document.getElementById('renewSubYearly').click();
            await new Promise((r) => setTimeout(r, 300));
            verifie('modale renew : « Annuel » → fin = début + 1 an EXACT (2028-01-05)', rEnd.value === '2028-01-05', rEnd.value);
            wra.document.getElementById('renewSubMonthly').click();
            await new Promise((r) => setTimeout(r, 300));
            verifie('modale renew : « Mensuel » → fin = début + 1 mois EXACT (2027-02-05)', rEnd.value === '2027-02-05', rEnd.value);
            wra.document.getElementById('renewSubNone').click();
            await new Promise((r) => setTimeout(r, 300));
            verifie('modale renew : « Formation/Atelier » → fin vidée', rEnd.value === '', rEnd.value);
            verifie('membres.html#renew=<id> : aucune erreur JS', erreursRA.length === 0, erreursRA.join(' | '));
        }
    }

    // Bouton « Enregistrer » de la modale renew : sauve formule + dates TELLES QU'AFFICHÉES (pas de renouvellement auto)
    {
        const coE = await fetch(`${origine}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
        const ckE = (coE.headers.get('set-cookie') || '').split(';')[0];
        const cree = await (await fetch(`${origine}/api/membres`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ckE }, body: JSON.stringify({ first_name: 'Test', last_name: 'Enregistrer', subscription: 'monthly', start_date: '2027-01-01', end_date: '2027-02-01' }) })).json();
        if (cree && cree.id) {
            const { errors: erreursSave, window: wsave } = await chargerPage(`membres.html#renew=${encodeURIComponent(cree.id)}`);
            await new Promise((r) => setTimeout(r, 900));
            const modSave = wsave.document.getElementById('renewAboModal');
            const btnSave = wsave.document.getElementById('renewAboSaveBtn');
            verifie('modale renew : bouton « Enregistrer » présent et modale ouverte', Boolean(modSave) && !modSave.hidden && Boolean(btnSave));
            if (btnSave) {
                // dates modifiées à la main (ex. jours de fermeture ajoutés à la fin)
                wsave.document.getElementById('renewAboStart').value = '2027-03-01';
                wsave.document.getElementById('renewAboEnd').value = '2027-04-15';
                btnSave.click();
                await new Promise((r) => setTimeout(r, 800));
                const apresSave = await (await fetch(`${origine}/api/membres/${encodeURIComponent(cree.id)}`)).json();
                verifie('modale renew : « Enregistrer » sauve les dates affichées telles quelles (sans recalcul auto) + modale fermée',
                    Boolean(apresSave) && apresSave.start_date === '2027-03-01' && apresSave.end_date === '2027-04-15' && apresSave.subscription === 'monthly' && modSave.hidden === true,
                    apresSave && (apresSave.subscription + ' | ' + apresSave.start_date + ' / ' + apresSave.end_date));
                verifie('modale renew : aucune erreur JS (bloc Enregistrer)', erreursSave.length === 0, erreursSave.join(' | '));
            }
        }
    }

    // v1.5.19 : « Pointer une visite » renvoie au dashboard (index.html#visite) — plus de mode checkin dans le picker
    const btnCheckin = whm.document.getElementById('quickCheckinBtn');
    verifie('membres.html : « Pointer une visite » = lien <a> vers index.html#visite', Boolean(btnCheckin) && btnCheckin.tagName === 'A' && (btnCheckin.getAttribute('href') || '') === 'index.html#visite', btnCheckin && btnCheckin.outerHTML.slice(0, 90));
    if (btnCheckin) {
        navHM.length = 0;
        btnCheckin.click();
        await new Promise((r) => setTimeout(r, 300));
        verifie('membres.html : clic « Pointer une visite » → navigation vers le dashboard', navHM.length > 0, navHM.join(' | '));
    }
    verifie('membres.html : aucune erreur JS (boutons + picker renew)', erreursHM.length === 0, erreursHM.join(' | '));
}

// ---- 1treize) v1.5.19 — index.html#visite ouvre directement la modale « Pointer une visite » du dashboard
{
    const { errors: erreursV, window: wvis } = await chargerPage('index.html#visite');
    await new Promise((r) => setTimeout(r, 1000));
    const modV = wvis.document.getElementById('checkinModal');
    verifie('index.html#visite : la modale « Pointer une visite » s\'ouvre directement', Boolean(modV) && !modV.hidden, modV && String(modV.hidden));
    verifie('index.html#visite : liste initiale affichée', wvis.document.querySelectorAll('#checkinResults li.checkin-item').length >= 1);
    verifie('index.html#visite : aucune erreur JS', erreursV.length === 0, erreursV.join(' | '));
}

// ---- 1novies) salles.html : la grille affiche les salles (bug v1.4.4 : getRoomPlanning recevait
// une DATE au lieu du MOIS attendu -> planning 400 -> page vide)
{
    const { errors: erreursS, window: ws } = await chargerPage('salles.html');
    await new Promise((r) => setTimeout(r, 1200));
    // v1.6.0 : grille SEMAINE \u2014 une LIGNE par salle (dynamique), 7 jours \u00d7 2 cr\u00e9neaux en colonnes
    const lignesSalles = [...ws.document.querySelectorAll('.room-planning tbody tr.room-row td.room-lbl')].map((t) => t.textContent.trim());
    verifie('salles.html : les 3 salles s\u2019affichent en LIGNES (une par salle)', lignesSalles.length === 3, lignesSalles.join(' | '));
    verifie('salles.html : ligne Grande salle pr\u00e9sente', lignesSalles.some((t) => t.indexOf('Grande') !== -1), lignesSalles.join(' | '));
    verifie('salles.html : 7 jours \u00d7 2 cr\u00e9neaux en colonnes (14 slot-h)', ws.document.querySelectorAll('.room-planning th.slot-h').length === 14);
    verifie('salles.html : 14 cellules par ligne de salle', ws.document.querySelectorAll('.room-planning tbody tr.room-row')[0] && ws.document.querySelectorAll('.room-planning tbody tr.room-row')[0].querySelectorAll('td.slot-cell').length === 14);
    verifie('salles.html : navigation semaine (label \u00ab \u2013 \u00bb)', ws.document.getElementById('monthLabel').textContent.includes('\u2013'), ws.document.getElementById('monthLabel').textContent);
    verifie('salles.html : agenda \u00e0 venir rendu sous la grille', ws.document.getElementById('agendaWrap').textContent.length > 0 && ws.document.getElementById('agendaWrap').querySelectorAll('.ag-jour, .empty-state').length > 0, ws.document.getElementById('agendaWrap').textContent.slice(0, 80));
    verifie('salles.html : aucune erreur JS', erreursS.length === 0, erreursS.join(' | '));
}

// ---- 1douzes) couleurs par catégorie (charte v1.4.5) : tablette=vert, trucs=ambre, formation=bleu
{
    const { window: wc } = await chargerPage('formations.html');
    await new Promise((r) => setTimeout(r, 1800));
    const d = wc.document;
    const couleurDeCarte = (titre) => {
        const carte = [...d.querySelectorAll('.f-card')].find((c) => (c.querySelector('.f-card-title')||{textContent:''}).textContent.indexOf(titre) !== -1);
        if (!carte) return '';
        const banner = carte.querySelector('.f-card-banner');
        return (banner && banner.getAttribute('style')) || '';
    };
    verifie('carte tablette/smartphone : bandeau vert #18A55F', couleurDeCarte('Secret').includes('#18A55F'), couleurDeCarte('Secret'));
    verifie('carte trucs et astuces : bandeau ambre #B26A00', couleurDeCarte('Trucs').includes('#B26A00'), couleurDeCarte('Trucs'));
    verifie('carte formation : bandeau bleu #2F9BE4', couleurDeCarte('découverte').includes('#2F9BE4'), couleurDeCarte('découverte'));
    // v1.4.7 : les entites HTML du site (&amp; &#8211; &rsquo;) doivent etre DECODEES
    const fl = await (await fetch(`${origine}/api/formations`)).json();
    const f305 = fl.find((x) => String(x.event_id) === '305');
    const cartesTxt = d.body.textContent || '';
    verifie('API : titre d\u00e9cod\u00e9 (& et \u2013, pas d\u2019entit\u00e9s)', f305 && f305.title.indexOf('& ') !== -1 && f305.title.indexOf('\u2013') !== -1 && f305.title.indexOf('&amp;') === -1, f305 && f305.title);
    verifie('page : le titre affich\u00e9 est propre (pas de &amp; visible)', !cartesTxt.includes('&amp;') && cartesTxt.includes('bo\u00eete mail & spam'), (cartesTxt.match(/Trucs[^\n]{0,40}/) || [''])[0]);
    // hero de la fiche : meme regle
    const { window: wh } = await chargerPage('formation.html?id=305');
    await new Promise((r) => setTimeout(r, 1200));
    const hero = wh.document.querySelector('.hero');
    verifie('hero fiche (trucs) : fond ambre #B26A00', Boolean(hero) && (hero.getAttribute('style')||'').includes('#B26A00'), hero && hero.getAttribute('style'));
}

// ---- 1treizes) salles auto-attribuées depuis le lieu du site + formations passées (v1.4.8)
{
    const fl2 = await (await fetch(`${origine}/api/formations`)).json();
    const f301 = fl2.find((x) => String(x.event_id) === '301');
    const f307 = fl2.find((x) => String(x.event_id) === '307');
    const f309 = fl2.find((x) => String(x.event_id) === '309');
    verifie('GS - Atelier du web → salle Grande attribuée automatiquement', f301 && f301.room_id === 'room-grande', f301 && f301.room_id);
    verifie('PS - Atelier du web → salle Petite attribuée automatiquement', f307 && f307.room_id === 'room-petite', f307 && f307.room_id);
    verifie('les 20 formations passées sont conservées par la sync', Boolean(f309), fl2.length);
    // page : la passée n'apparait qu'avec le filtre « Toutes »
    const { window: wfp } = await chargerPage('formations.html');
    await new Promise((r) => setTimeout(r, 1800));
    const presente = () => [...wfp.document.querySelectorAll('.f-card-title')].some((t) => t.textContent.indexOf('passee de janvier') !== -1);
    verifie('filtre « À venir » : la formation passée est masquée', !presente());
    wfp.document.querySelector('[data-period="all"]').click();
    await new Promise((r) => setTimeout(r, 400));
    verifie('filtre « Toutes » : la formation passée est affichée', presente());
}

// ---- 1quatorzes) parametres.html : ajout d'un membre de l'equipe technique + carte formateurs (v1.4.10)
{
    const { errors: erreursP, window: wp2 } = await chargerPage('parametres.html');
    await new Promise((r) => setTimeout(r, 900));
    verifie('parametres.html : aucune erreur JS', erreursP.length === 0, erreursP.join(' | '));
    const inp = wp2.document.getElementById('newTeamMemberName');
    const btn = wp2.document.getElementById('addTeamMemberBtn');
    verifie('parametres.html : champ ajout equipe present', Boolean(inp && btn));
    inp.value = 'Theo Modo';
    btn.click();
    await new Promise((r) => setTimeout(r, 800));
    verifie('parametres.html : membre d\u00e9quipe ajout\u00e9 et list\u00e9', [...wp2.document.querySelectorAll('#teamList li')].some((li) => li.textContent.indexOf('Theo Modo') !== -1));
    const formateurs = [...wp2.document.querySelectorAll('#formateursListe li')].map((li) => li.textContent);
    verifie('parametres.html : carte Formateurs pr\u00e9sente avec l\u2019organisateur du site', formateurs.some((t) => t.indexOf('Nadia Franchi') !== -1), formateurs.join(' | '));
    verifie('parametres.html : plus de s\u00e9parateur \u00ab Affichage \u00bb', !wp2.document.body.textContent.includes('Affichage'));
    // v1.5.1 : la carte Formateurs doit etre SOEUR de la carte Équipe technique (pas imbriquée dedans)
    const carteEquipe = wp2.document.getElementById('teamTitle').closest('.settings-card');
    const carteFormateurs = wp2.document.getElementById('formateursTitle').closest('.settings-card');
    verifie('parametres.html : Formateurs hors de la carte Équipe technique (cartes soeurs)', Boolean(carteEquipe) && Boolean(carteFormateurs) && !carteEquipe.contains(carteFormateurs));
}

// ---- 1quindedeces) v1.5.0 : locations de salles \u2014 modale, filtre, fiche, planning salles, sidebar ----
{
    // Une location "pass\u00e9e" (hier) et le filtre \u00c0 venir / Toutes
    const coL = await fetch(`${origine}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
    const ckL = (coL.headers.get('set-cookie') || '').split(';')[0];
    etatCookies.value = ckL; // les fetch de la page doivent porter la session admin
    const hier = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    await fetch(`${origine}/api/locations`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ckL },
        body: JSON.stringify({ titre: 'Yoga de test pass\u00e9', room_id: 'room-petite', dates: [{ date: hier, slot: 'AM' }] }) });

    const { errors: erreursLoc, window: wl, alertes: alLoc } = await chargerPage('locations.html');
    await new Promise((r) => setTimeout(r, 800));
    verifie('locations.html : aucune erreur JS', erreursLoc.length === 0, erreursLoc.join(' | '));
    verifie('locations.html : la location pass\u00e9e est masqu\u00e9e (\u00c0 venir)', ![...wl.document.querySelectorAll('.f-card-title')].some((t) => t.textContent.includes('Yoga de test pass')), [...wl.document.querySelectorAll('.f-card-title')].map((t) => t.textContent).join(' | '));
    wl.document.querySelector('[data-period="all"]').click();
    await new Promise((r) => setTimeout(r, 400));
    verifie('locations.html : filtre \u00ab Toutes \u00bb affiche la pass\u00e9e', [...wl.document.querySelectorAll('.f-card-title')].some((t) => t.textContent.includes('Yoga de test pass')));

    // Modale de cr\u00e9ation : clic r\u00e9el + saisie + JOURN\u00c9E \u2192 2 s\u00e9ances AM+PM en base
    wl.document.querySelector('[data-period="upcoming"]')?.click();
    wl.localStorage.setItem('gimaweb_deverrouille_jusquau', String(Date.now() + 25 * 60 * 1000)); // d\u00e9verrouill\u00e9 (session cookie d\u00e9j\u00e0 \u00e9tablie)
    wl.document.getElementById('newLocationBtn').click();
    await new Promise((r) => setTimeout(r, 600));
    const modaleL = wl.document.getElementById('locationModal');
    verifie('locations.html : clic \u00ab Nouvelle location \u00bb ouvre la modale', Boolean(modaleL) && !modaleL.hidden);
    verifie('locations.html : le s\u00e9lecteur de salles est rempli', wl.document.getElementById('locSalle').options.length >= 3, wl.document.getElementById('locSalle').options.length);
    // v1.5.3 : sélecteur date+créneau avec bouton « Ajouter » (occurrences multiples / irrégulières)
    verifie('locations.html : occurrences en grille .loc-grid (bouton Ajouter présent)', Boolean(wl.document.querySelector('#locationModal .loc-grid')) && Boolean(wl.document.getElementById('locAddDate')) && Boolean(wl.document.getElementById('locChips')));
    wl.document.getElementById('locTitre').value = 'Asso Test DOM';
    const demain = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const apresdemain = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    // occurrence 1 : journée complète (AM+PM)
    wl.document.getElementById('locDate').value = demain;
    wl.document.getElementById('locCreneau').value = 'JOURNEE';
    wl.document.getElementById('locAddDate').click();
    verifie('locations.html : « + Ajouter » crée une chip d’occurrence (compteur 1)', wl.document.querySelectorAll('#locChips .loc-chip').length === 1 && wl.document.getElementById('locOccCount').textContent === '1');
    verifie('locations.html : la date auto-avance d’un jour après ajout', wl.document.getElementById('locDate').value === apresdemain, wl.document.getElementById('locDate').value);
    // doublon refusé : même date, même créneau
    wl.document.getElementById('locDate').value = demain;
    wl.document.getElementById('locCreneau').value = 'JOURNEE';
    wl.document.getElementById('locAddDate').click();
    verifie('locations.html : occurrence doublon refusée (compteur reste 1, message)', wl.document.querySelectorAll('#locChips .loc-chip').length === 1 && wl.document.getElementById('locOccErreur').style.display !== 'none');
    // occurrence 2 : après-midi irrégulier
    wl.document.getElementById('locDate').value = apresdemain;
    wl.document.getElementById('locCreneau').value = 'PM';
    wl.document.getElementById('locAddDate').click();
    verifie('locations.html : 2 occurrences listées (jour + PM isolé)', wl.document.querySelectorAll('#locChips .loc-chip').length === 2);
    // suppression d’une chip puis re-ajout (le ✕ marche)
    [...wl.document.querySelectorAll('#locChips .loc-chip')].find((c) => c.textContent.includes('Après-midi')).querySelector('.loc-chip-x').click();
    verifie('locations.html : le ✕ retire une occurrence (compteur 1)', wl.document.querySelectorAll('#locChips .loc-chip').length === 1);
    wl.document.getElementById('locDate').value = apresdemain;
    wl.document.getElementById('locCreneau').value = 'PM';
    wl.document.getElementById('locAddDate').click();
    // v1.5.6 : salle PAR occurrence — on change de salle pour la 3ème
    wl.document.getElementById('locSalle').value = 'room-petite';
    var selAnimOcc = wl.document.getElementById('locAnimateurOcc');
    selAnimOcc.value = 'Nadia Franchi';
    const apres3 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    wl.document.getElementById('locDate').value = apres3;
    wl.document.getElementById('locCreneau').value = 'AM';
    wl.document.getElementById('locAddDate').click();
    verifie('locations.html : salle présélectionnée conservée après ajout (sticky)', wl.document.getElementById('locSalle').value === 'room-petite', wl.document.getElementById('locSalle').value);
    verifie('locations.html : animateur conservé après ajout (sticky)', selAnimOcc.value === 'Nadia Franchi', selAnimOcc.value);
    verifie('locations.html : la chip montre l\u2019animateur de l\u2019occurrence', [...wl.document.querySelectorAll('#locChips .loc-chip')].some((c) => c.textContent.includes('Nadia Franchi')), [...wl.document.querySelectorAll('#locChips .loc-chip')].map((c) => c.textContent).join(' | '));
    verifie('locations.html : la chip montre la salle de l\u2019occurrence', [...wl.document.querySelectorAll('#locChips .loc-chip')].some((c) => c.textContent.includes('Petite salle')), [...wl.document.querySelectorAll('#locChips .loc-chip')].map((c) => c.textContent).join(' | '));
    wl.document.getElementById('locSave').click();
    await new Promise((r) => setTimeout(r, 900));
    verifie('locations.html : soumission ferme la modale (créée)', modaleL.hidden === true, alLoc.join(' | '));
    const locsServeur = await (await fetch(`${origine}/api/locations`)).json();
    const creee = locsServeur.find((l) => l.titre === 'Asso Test DOM');
    verifie('locations.html : la location créée est en base (via la modale)', Boolean(creee), locsServeur.map((l) => l.titre));
    const ficheCreee = creee && await (await fetch(`${origine}/api/locations/${creee.id}`)).json();
    verifie('locations.html : 4 séances en base (jour + PM + occurrence avec salle distincte)', Boolean(ficheCreee) && ficheCreee.dates.length === 4 && ficheCreee.dates.filter((x) => x.date === demain).map((x) => x.slot).join(',') === 'AM,PM' && ficheCreee.dates.filter((x) => x.date === apresdemain).map((x) => x.slot).join(',') === 'PM', ficheCreee);
    verifie('locations.html : salle PAR date en base (la 3e occurrence en Petite)', ficheCreee && ficheCreee.dates.some((x) => x.date === apres3 && x.slot === 'AM' && x.room_id === 'room-petite' && x.room_name === 'Petite salle'), ficheCreee && ficheCreee.dates);
    verifie('locations.html : animateur PAR date en base (la 3e occurrence animée)', ficheCreee && ficheCreee.dates.some((x) => x.date === apres3 && x.slot === 'AM' && x.animateur === 'Nadia Franchi'), ficheCreee && ficheCreee.dates.map((x) => x.animateur));
    verifie('locations.html : la carte apparaît dans la grille', [...wl.document.querySelectorAll('.f-card-title')].some((t) => t.textContent.includes('Asso Test DOM')));
    verifie('locations.html : la carte appara\u00eet dans la grille', [...wl.document.querySelectorAll('.f-card-title')].some((t) => t.textContent.includes('Asso Test DOM')));

    // Fiche location.html?id \u2014 rendue sans erreur, hero + s\u00e9ances
    const { errors: erreursF2, window: wf2, navigations: navL } = await chargerPage(`location.html?id=${encodeURIComponent(creee.id)}`);
    await new Promise((r) => setTimeout(r, 900));
    const heroL = wf2.document.querySelector('.hero');
    verifie('location.html?id : fiche rendue sans erreur (hero + titre)', erreursF2.length === 0 && Boolean(heroL) && heroL.textContent.includes('Asso Test DOM'), erreursF2.join(' | '));
    verifie('location.html?id : 4 séances affichées (salle par séance)', (wf2.document.body.textContent || '').includes('4 séances') || wf2.document.querySelectorAll('#locationContent li').length === 4, wf2.document.querySelectorAll('#locationContent li').length);

    // v1.5.7 : modale « Modifier » de la fiche (champs + occurrences pré-remplies)
    wf2.localStorage.setItem('gimaweb_deverrouille_jusquau', String(Date.now() + 25 * 60 * 1000));
    wf2.document.getElementById('locEditBtn').click();
    await new Promise((r) => setTimeout(r, 700));
    const modEdit = wf2.document.getElementById('locEditModal');
    verifie('location.html : clic « Modifier » ouvre la modale d\u2019édition', Boolean(modEdit) && !modEdit.hidden);
    verifie('location.html : titre pré-rempli', wf2.document.getElementById('editLocTitre').value === 'Asso Test DOM', wf2.document.getElementById('editLocTitre').value);
    const chipsEdit = wf2.document.querySelectorAll('#editLocChips .loc-chip');
    verifie('location.html : occurrences pré-remplies (3 chips, AM+PM fusionn\u00e9s en Journ\u00e9e)', chipsEdit.length === 3, [...chipsEdit].map((c) => c.textContent.trim()).join(' | '));
    wf2.document.getElementById('editLocTitre').value = 'Asso Test DOM v2';
    // retirer l'occurrence PM (Après-midi isolée)
    [...chipsEdit].find((c) => c.textContent.includes('Apr') && c.textContent.includes('midi')).querySelector('.loc-chip-x').click();
    await new Promise((r) => setTimeout(r, 200));
    verifie('location.html : ✕ retire une occurrence dans la modale (2 chips)', wf2.document.querySelectorAll('#editLocChips .loc-chip').length === 2);
    wf2.document.getElementById('editLocSave').click();
    await new Promise((r) => setTimeout(r, 900));
    verifie('location.html : Enregistrer ferme la modale et rafraîchit la fiche', modEdit.hidden === true && wf2.document.querySelector('.hero').textContent.includes('v2'), wf2.document.querySelector('.hero') && wf2.document.querySelector('.hero').textContent.slice(0, 60));
    const ficheV2 = await (await fetch(`${origine}/api/locations/${creee.id}`)).json();
    verifie('location.html : PUT par la modale — 3 séances en base et titre v2', ficheV2.titre === 'Asso Test DOM v2' && ficheV2.dates.length === 3, { titre: ficheV2.titre, n: ficheV2.dates.length });


    // salles.html : la cellule location occupe la grille (class slot-location + lien location.html)
    const { errors: erreursS2, window: ws2 } = await chargerPage('salles.html');
    await new Promise((r) => setTimeout(r, 1200));
    const cellule = [...ws2.document.querySelectorAll('a.slot-location')].find((c) => c.textContent.includes('Asso Test DOM'));
    verifie('salles.html : la location nouvelle occupe une cellule (class slot-location)', Boolean(cellule) && cellule.textContent.includes('\ud83d\udd11'), cellule && cellule.textContent);
    verifie('salles.html : la cellule pointe vers location.html?id', Boolean(cellule) && cellule.getAttribute('href').startsWith('location.html?id='), cellule && cellule.getAttribute('href'));
    verifie('salles.html : aucune erreur JS avec la location dans le planning', erreursS2.length === 0, erreursS2.join(' | '));
    verifie('salles.html : la location appara\u00eet aussi dans l\u2019agenda \u00e0 venir', ws2.document.getElementById('agendaWrap').textContent.includes('Asso Test DOM') || ws2.document.getElementById('agendaWrap').textContent.includes('Loc du jour'), ws2.document.getElementById('agendaWrap').textContent.slice(0, 120));
    // v1.5.10 : ligne de salle DYNAMIQUE — ajouter une salle en admin fait appara\u00eetre une ligne, la retirer la fait dispara\u00eetre
    const coS = await fetch(`${origine}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
    const ckS = (coS.headers.get('set-cookie') || '').split(';')[0];
    await fetch(`${origine}/api/salles`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ckS }, body: JSON.stringify({ name: 'Salle test M7', capacity: 4 }) });
    const { window: ws4 } = await chargerPage('salles.html');
    await new Promise((r) => setTimeout(r, 1200));
    const lignesApres = [...ws4.document.querySelectorAll('.room-planning tbody tr.room-row td.room-lbl')].map((t) => t.textContent.trim());
    verifie('salles.html : salle ajout\u00e9e en admin \u2192 4 lignes (dont Salle test M7)', lignesApres.length === 4 && lignesApres.some((t) => t.includes('Salle test M7')), lignesApres.join(' | '));
    const idNouvelle = (await (await fetch(`${origine}/api/salles`)).json()).find((r) => r.name === 'Salle test M7').id;
    await fetch(`${origine}/api/salles/${idNouvelle}`, { method: 'DELETE', headers: { Cookie: ckS } });
    const { window: ws5 } = await chargerPage('salles.html');
    await new Promise((r) => setTimeout(r, 1200));
    const lignesFinal = [...ws5.document.querySelectorAll('.room-planning tbody tr.room-row td.room-lbl')].map((t) => t.textContent.trim());
    verifie('salles.html : salle retir\u00e9e en admin \u2192 retour \u00e0 3 lignes', lignesFinal.length === 3 && !lignesFinal.some((t) => t.includes('Salle test M7')), lignesFinal.join(' | '));

    // Sidebar : Locations sous Salles, Suggestions \u00e9pingl\u00e9e en bas (hors nav m\u00e9tier)
}
{
    // v1.5.4 : les locations d'aujourd'hui occupent l'agenda du jour du dashboard ;
    // pas de carte « prochaines locations » (demande du porteur — l'info vit dans locations.html),
    // en revanche une carte « Locations » avec 3 KPI sur stats.html
    const coD = await fetch(`${origine}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
    const ckD = (coD.headers.get('set-cookie') || '').split(';')[0];
    etatCookies.value = ckD;
    const auj = new Date().toISOString().slice(0, 10);
    await fetch(`${origine}/api/locations`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ckD },
        body: JSON.stringify({ titre: 'Loc du jour dashboard', room_id: 'room-grande', animateur: 'Nadia Franchi', dates: [{ date: auj, slot: 'PM' }] }) });

    const flotD = await (await fetch(`${origine}/api/agregats/flot`)).json();
    verifie('flot : agenda du jour contient la location d\u2019aujourd\u2019hui (type location)', flotD.agenda.some((a) => a.type === 'location' && a.title === 'Loc du jour dashboard'), flotD.agenda.length);

    const { errors: erreursDash, window: wdash2 } = await chargerPage('index.html');
    await new Promise((r) => setTimeout(r, 1000));
    verifie('dashboard : la location du jour occupe l\u2019agenda « Aujourd\u2019hui à l\u2019Atelier \u00bb', wdash2.document.getElementById('todayAgenda').textContent.includes('Loc du jour dashboard'), wdash2.document.getElementById('todayAgenda').textContent.slice(0, 100));
    verifie('dashboard : aucune erreur JS avec les locations', erreursDash.length === 0, erreursDash.join(' | '));

    // stats.html : carte « 🔑 Locations » — 3 KPI (créneaux ce mois, à venir, salle top)
    const st = await (await fetch(`${origine}/api/agregats/stats`)).json();
    verifie('stats API : locations.creneaux_mois >= 1 (la loc du jour compte)', st.locations && st.locations.creneaux_mois >= 1, st.locations);
    const { errors: erreursStats, window: ws3 } = await chargerPage('stats.html');
    await new Promise((r) => setTimeout(r, 900));
    const carteS = ws3.document.querySelectorAll('#statLocMonth, #statLocUpcoming, #statLocTopRoom');
    verifie('stats.html : carte Locations rendue (3 KPI)', carteS.length === 3 && ws3.document.getElementById('statLocMonth').textContent.indexOf('cr') !== -1, ws3.document.getElementById('statLocMonth') && ws3.document.getElementById('statLocMonth').textContent);
    verifie('stats.html : salle top affichée (Grande salle)', ws3.document.getElementById('statLocTopRoom').textContent.includes('Grande salle'), ws3.document.getElementById('statLocTopRoom').textContent);
    const titresCartes = [...ws3.document.querySelectorAll('#statsMosaic .stat-card h2')].map((h) => h.textContent.trim());
    const iTitres = { ret: titresCartes.findIndex((t) => t.includes('R')), loc: titresCartes.findIndex((t) => t.includes('Locations')), mot: titresCartes.findIndex((t) => t.includes('Motifs')) };
    verifie('stats.html : carte Locations rang\u00e9e 4e, apr\u00e8s R\u00e9tention et avant Motifs', iTitres.ret !== -1 && iTitres.loc === iTitres.ret + 1 && iTitres.mot === iTitres.loc + 1, titresCartes.join(' | '));
    verifie('stats.html : aucune erreur JS', erreursStats.length === 0, erreursStats.join(' | '));

    const { window: wnav } = await chargerPage('membres.html');
    await new Promise((r) => setTimeout(r, 500));
    const nav = wnav.document.querySelector('nav.side-nav') || wnav.document.querySelector('nav');
    const liens = nav ? [...nav.querySelectorAll('a')].map((a) => ({ href: a.getAttribute('href'), txt: a.textContent.trim() })) : [];
    const idxSalles = liens.findIndex((l) => (l.href || '').includes('salles.html'));
    const idxLoc = liens.findIndex((l) => (l.href || '').includes('locations.html'));
    verifie('sidebar : \u00ab Locations \u00bb juste sous \u00ab Salles \u00bb dans la nav', idxSalles !== -1 && idxLoc === idxSalles + 1, liens.map((l) => l.href).join(' | '));
    const extra = wnav.document.querySelector('.side-extra');
    verifie('sidebar : Suggestions dans .side-extra (hors nav m\u00e9tier)', Boolean(extra) && extra.textContent.includes('Suggestions') && !(nav && nav.textContent.includes('Suggestions')), extra && extra.textContent.trim());
}

// ---- 2) membres.html : le bouton « Importer XML » fonctionne DE BOUT EN BOUT ----
const { dom, window, errors } = await chargerPage('membres.html');
await new Promise((r) => setTimeout(r, 300));
const doc = window.document;
const importBtn = doc.getElementById('importBtn');
verifie('membres.html : bouton Importer XML présent', Boolean(importBtn));
verifie('membres.html : modale d\u2019import présente dans le HTML', Boolean(doc.getElementById('importModal')));

// auth : la garde ensureUnlocked doit montrer l\u2019écran de déverrouillage \u2192 on saisit le mot de passe
importBtn.click();
await new Promise((r) => setTimeout(r, 400));
const unlockVisible = ![...doc.querySelectorAll('.modal-overlay')].every((m) => m.hidden)
    || Boolean(doc.querySelector('input[type="password"]'));
verifie('clic Importer XML : une modale apparait (garde ou import)', unlockVisible);
const pwd = doc.querySelector('input[type="password"]');
if (pwd) {
    pwd.value = 'chantier';
    const form = pwd.closest('form');
    if (form) form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    else pwd.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 600));
    await new Promise((r) => setTimeout(r, 600));
}
const importModal = doc.getElementById('importModal');
verifie('après déverrouillage : modale d\u2019import visible', Boolean(importModal) && !importModal.hidden);

// ---- 3) Scénario de production v1.2.2 : le serveur redémarre (sessions en mémoire purgées)
// mais le navigateur garde sa mémoire locale « déverrouillé » + un cookie périmé
// → le clic doit RE-ouvrir la modale de mot de passe, pas renvoyer un 401 à l'API ----
await fetch(`${origine}/api/auth/deconnexion`, { method: 'POST', headers: { ...(etatCookies.value ? { Cookie: etatCookies.value } : {}) } });
const memLocale = window.localStorage.getItem('gimaweb_deverrouille_jusquau');
verifie('mémoire locale dit encore « déverrouillé » (scénario reconstitué)', Boolean(memLocale));
importBtn.click();
await new Promise((r) => setTimeout(r, 500));
const pass2 = doc.querySelector('#adw-auth-form input[type="password"]');
verifie('clic après purge de session : la modale de mot de passe RE-apparaît (pas de 401)', Boolean(pass2));
if (pass2) {
    const form2 = pass2.closest('form');
    pass2.value = 'chantier';
    form2.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 900));
    verifie('re-déverrouillage : modale d\u2019import à nouveau visible', importModal && !importModal.hidden);
}


// ---- 1quinziemes) v1.6.0 M11b : intégration calendrier Nextcloud — carte Paramètres + modale Locations (E2E DOM)
{
    const co = await fetch(`${origine}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
    etatCookies.value = (co.headers.get('set-cookie') || '').split(';')[0];
    const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
    async function deverrouiller(w) {
        const pass = w.document.querySelector('#adw-auth-form input[type="password"]');
        if (pass) {
            pass.value = 'chantier';
            pass.closest('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
            await attendre(900);
        }
    }

    // --- Paramètres : poser le home via l'URL CalDAV d'un calendrier, découvrir, sélectionner ---
    const { errors: erreursP2, window: wp3 } = await chargerPage('parametres.html');
    await attendre(900);
    verifie('parametres.html : carte Calendrier Nextcloud présente (champs + boutons)', Boolean(
        wp3.document.getElementById('calHomeUrl') && wp3.document.getElementById('calSaveBtn') &&
        wp3.document.getElementById('calClearBtn') && wp3.document.getElementById('calDiscoverBtn') &&
        wp3.document.getElementById('calList') && wp3.document.getElementById('calStatus')));
    const noteCarte = wp3.document.querySelector('.settings-card[aria-labelledby="calTitle"] .settings-note');
    verifie('carte calendrier simplifiée (plus de liste d’étapes ; champs URL/user/pass + boutons présents)', !wp3.document.getElementById('calMiseEnRoute') && Boolean(wp3.document.getElementById('calHomeUrl') && wp3.document.getElementById('calUser') && wp3.document.getElementById('calPass') && wp3.document.getElementById('calSaveBtn') && wp3.document.getElementById('calDiscoverBtn')));
    const genBtn = wp3.document.getElementById('adwSecretGenBtn');
    verifie('carte secret plugin : bouton « 🎲 Générer » présent', Boolean(genBtn));
    if (genBtn) {
        genBtn.click();
        verifie('clic « Générer » → champ rempli d’un secret hex 64 caractères', /^[0-9a-f]{64}$/.test(wp3.document.getElementById('adwPluginSecret').value), wp3.document.getElementById('adwPluginSecret').value.slice(0, 12));
    }
    verifie('carte : la note rappelle le .env prioritaire (NEXTCLOUD_USER/NEXTCLOUD_PASS)', Boolean(noteCarte) && noteCarte.textContent.includes('NEXTCLOUD_USER') && noteCarte.textContent.includes('.env'), noteCarte && noteCarte.textContent.slice(0, 80));
    // v1.6.x : sous-menu d'ancres dans la sidebar quand on est dans Paramètres
    const subnav = wp3.document.getElementById('sideSubnav');
    const liens = subnav ? [...subnav.querySelectorAll('a[href^="#"]')] : [];
    verifie('sidebar : sous-menu visible sous « Paramètres » avec une ancre par carte (9)', Boolean(subnav && !subnav.hidden && liens.length === 9), liens.map((a) => a.getAttribute('href')).join(','));
    verifie('chaque ancre cible une carte existante (dont #card-calendrier « Calendrier Nextcloud »)', liens.length > 0 && liens.every((a) => wp3.document.getElementById(a.getAttribute('href').slice(1))) && liens.some((a) => a.getAttribute('href') === '#card-calendrier' && a.textContent.includes('Calendrier')), liens.map((a) => a.textContent).join(' | '));
    verifie('parametres.html : aucune erreur JS', erreursP2.length === 0, erreursP2.join(' | '));
    wp3.document.getElementById('calHomeUrl').value = 'http://127.0.0.1:32993/remote.php/dav/calendars/adw/locations/';
    wp3.document.getElementById('calUser').value = 'adw';
    wp3.document.getElementById('calPass').value = 'app-pass-dom';
    wp3.document.getElementById('calSaveBtn').click();
    await attendre(700);
    const statutCal = wp3.document.getElementById('calStatus').textContent;
    verifie('carte : home enregistré (normalisé depuis l’URL d’un calendrier), affiché masqué', /enregistré/i.test(statutCal) && !statutCal.includes('32993'), statutCal);
    verifie('carte : connexion Nextcloud depuis la page (user adw, mot de passe masqué ••••)', /identifiants : adw \(carte\), mot de passe •+/.test(statutCal) && !statutCal.includes('app-pass-dom'), statutCal);
    const cfgApi = await (await fetch(`${origine}/api/calendrier/config`, { headers: { Cookie: etatCookies.value } })).json();
    verifie('API config : creds source=settings, pass jamais renvoyé en clair', cfgApi.creds.source === 'settings' && cfgApi.creds.user === 'adw' && cfgApi.creds.passPresente === true && !JSON.stringify(cfgApi).includes('app-pass-dom'), cfgApi.creds);
    wp3.document.getElementById('calDiscoverBtn').click();
    await attendre(900);
    const checks = [...wp3.document.querySelectorAll('.cal-check')];
    verifie('découverte : 1 calendrier « Locations » listé, coché (actif par défaut)', checks.length === 1 && checks[0].getAttribute('data-cal-nom') === 'Locations' && checks[0].checked, checks.map((c) => c.getAttribute('data-cal-nom')).join(','));
    const saveActifs = wp3.document.getElementById('calSaveActifsBtn');
    verifie('bouton « Enregistrer la sélection » rendu', Boolean(saveActifs));
    if (saveActifs) { saveActifs.click(); await attendre(700); }
    verifie('sélection enregistrée (statut)', /Sélection enregistrée/.test(wp3.document.getElementById('calStatus').textContent), wp3.document.getElementById('calStatus').textContent);

    // --- Locations : modale de revue, sync, « marquer comme location » ---
    const { errors: erreursL, window: wl } = await chargerPage('locations.html');
    await attendre(900);
    verifie('locations.html : bouton « Calendrier Nextcloud » + modale présents', Boolean(wl.document.getElementById('calOpenBtn') && wl.document.getElementById('calModal') && wl.document.getElementById('calQueue') && wl.document.getElementById('calSyncBtn')));
    wl.document.getElementById('calOpenBtn').click();
    await attendre(600);
    await deverrouiller(wl); // la modale de mot de passe s'ouvre (1er accès), on la valide
    await attendre(900);
    verifie('modale calendrier ouverte après déverrouillage', wl.document.getElementById('calModal').hidden === false);
    wl.document.getElementById('calSyncBtn').click();
    await attendre(1500);
    verifie('sync DOM : statut affiché (1 événement ajouté)', /ajout/.test(wl.document.getElementById('calSyncStatus').textContent), wl.document.getElementById('calSyncStatus').textContent);
    const item = wl.document.querySelector('#calQueue .checkin-item');
    verifie('file de revue : 1 événement rendu (titre + calendrier)', Boolean(item) && item.textContent.includes('Location DOM test') && item.textContent.includes('Locations'), item && item.textContent.slice(0, 120));
    verifie('badge « à revue » = 1 sur le bouton', wl.document.getElementById('calBadge').textContent === '1' && wl.document.getElementById('calBadge').hidden === false, wl.document.getElementById('calBadge').textContent);
    const btnLoc = item && item.querySelector('[data-cal-loc]');
    verifie('bouton « Marquer comme location » présent', Boolean(btnLoc));
    btnLoc.click();
    await attendre(600);
    const form = item.querySelector('[data-cal-form]');
    const sel = form && form.querySelector('[data-cal-salle]');
    verifie('formulaire ouvert, salle pré-sélectionnée « Grande salle » depuis LOCATION', Boolean(form && !form.hidden) && sel && sel.value === 'room-grande', sel && sel.value);
    verifie('aperçu conflits : aucun conflit (créneau libre)', /aucun conflit/i.test(form.querySelector('[data-cal-hint]').textContent), form.querySelector('[data-cal-hint]').textContent);
    form.querySelector('[data-cal-creer]').click();
    await attendre(1200);
    const locs = await (await fetch(`${origine}/api/locations`, { headers: { Cookie: etatCookies.value } })).json();
    const locDom = locs.find((l) => l.calendar_uid === 'dom-001@nextcloud');
    verifie('location créée via la modale (liée calendar_uid)', Boolean(locDom) && locDom.titre.includes('DOM test'), JSON.stringify(locs.map((l) => l.calendar_uid)));
    verifie('file de revue vidée après traitement', wl.document.querySelectorAll('#calQueue .checkin-item').length === 0);
    verifie('locations.html : aucune erreur JS', erreursL.length === 0, erreursL.join(' | '));
}

// fichier XML (comme un file input) : preview
const xml = '<dataroot><Tbl_Membres><Num_id>9001</Num_id><Nom>Testdom</Nom><Pr_x00E9_nom>Vera</Pr_x00E9_nom></Tbl_Membres></dataroot>';
const results = await fetch(`${origine}/api/membres/import`, {
    method: 'POST',
    body: JSON.stringify({ xml, essai: true }),
    headers: { 'Content-Type': 'application/json', ...(etatCookies.value ? { Cookie: etatCookies.value } : {}) },
});
verifie('essai serveur : 1 fiche analysée', results.status === 200 && (await results.json()).analyses === 1);

if (erreursServeur) console.log('stderr serveur :', erreursServeur);
srv.kill();
mock.close();
await new Promise((r) => setTimeout(r, 300));
console.log(`\n${ok}/${tout} vérifications réussies`);
process.exit(ok === tout ? 0 : 1);
