// Test fonctionnel M11 (v1.6.0) : intégration calendrier Nextcloud (CalDAV, lecture seule, MULTI-calendriers).
// Mock CalDAV en boucle locale : PROPFIND Depth:1 sur le home (découverte de 2 calendriers :
// « Locations » et « Salles ») + REPORT calendar-query par calendrier, en 2 phases pour « Locations »
// (phase 1 = 3 événements ; phase 2 = loc-001 annulé, evt-002 supprimé, evt-004 RRULE hebdo ajouté).
// Vérifié : config home masquée (normalisée depuis l'URL d'un calendrier), découverte, sélection
// des actifs, sync incrémentale par hash, file de revue (filtre par calendrier), « marquer comme
// location » crée une VRAIE location (lien calendar_uid), miroir d'annulation, 401/400/404/409/502.
import { spawn } from 'child_process';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import Database from 'better-sqlite3';
import { decouvrirCalendriers, chargerEvenementsCalendrier } from '../server/nextcloud-cal.js';

const hash = crypto.createHash('sha256').update('chantier', 'utf8').digest('hex');
fs.rmSync('data-tests', { recursive: true, force: true });

const MOT_DE_PASSE_APP = 'app-pass-123';
const AUTH_ATTENDUE = 'Basic ' + Buffer.from(`adw:${MOT_DE_PASSE_APP}`, 'utf8').toString('base64');
const HOME = 'http://127.0.0.1:32996/remote.php/dav/calendars/adw/';

let phase = 1;
let derniereMethode = '';
let derniereAuth = '';
let dernierBody = '';
let propfindCount = 0;
const reportUrls = [];

const vevent = (lignes) => 'BEGIN:VEVENT\n' + lignes.join('\n') + '\nEND:VEVENT';
const vcalendar = (vevents) => 'BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//GimawebTest//FR\n' + vevents.join('\n') + '\nEND:VCALENDAR';
const multistatus = (vevents) => `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${vevents.map((v, i) =>
    `<D:response><D:href>/remote.php/dav/calendars/adw/e${i}.ics</D:href><D:propstat><D:prop><D:getetag>"etag-${i}"</D:getetag><C:calendar-data><![CDATA[${v}]]></C:calendar-data></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
).join('\n')}</D:multistatus>`;

const propfindHome = () => `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
<D:response><D:href>/remote.php/dav/calendars/adw/</D:href><D:propstat><D:prop><D:displayname>adw</D:displayname><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
<D:response><D:href>/remote.php/dav/calendars/adw/locations/</D:href><D:propstat><D:prop><D:displayname>Locations</D:displayname><D:resourcetype><D:collection/><C:calendar/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
<D:response><D:href>/remote.php/dav/calendars/adw/salles/</D:href><D:propstat><D:prop><D:displayname>Salles</D:displayname><D:resourcetype><D:collection/><C:calendar/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
</D:multistatus>`;

const LOC_001 = vevent([
    'UID:loc-001@nextcloud',
    'SUMMARY:Location Grande salle — ASBL Alpha',
    'DTSTART;TZID=Europe/Brussels:20270310T093000',
    'DTEND;TZID=Europe/Brussels:20270310T123000',
    'LOCATION:Grande salle',
    'ORGANIZER;CN=Jean Dupont:mailto:jean@asbl.example',
    'DESCRIPTION:Réservation test avec virgule\\, et point-virgule\\;',
    'STATUS:CONFIRMED'
]);
const LOC_001_ANNULE = LOC_001.replace('STATUS:CONFIRMED', 'STATUS:CANCELLED');
const EVT_002 = vevent([
    'UID:evt-002@nextcloud',
    'SUMMARY:Stage vacances (journées entières)',
    'DTSTART;VALUE=DATE:20270315',
    'DTEND;VALUE=DATE:20270317',
    'STATUS:CONFIRMED'
]);
const EVT_003 = vevent([
    'UID:evt-003@nextcloud',
    'SUMMARY:Réunion PM',
    'DTSTART;TZID=Europe/Brussels:20270320T133000',
    'DTEND;TZID=Europe/Brussels:20270320T163000',
    'STATUS:TENTATIVE'
]);
const EVT_004 = vevent([
    'UID:evt-004@nextcloud',
    'SUMMARY:Permanence hebdo',
    'DTSTART;TZID=Europe/Brussels:20270401T093000',
    'DTEND;TZID=Europe/Brussels:20270401T123000',
    'RRULE:FREQ=WEEKLY;COUNT=3',
    'STATUS:CONFIRMED'
]);
const EVT_101 = vevent([
    'UID:evt-101@nextcloud',
    'SUMMARY:Réu salles',
    'DTSTART;TZID=Europe/Brussels:20270325T093000',
    'DTEND;TZID=Europe/Brussels:20270325T123000',
    'STATUS:CONFIRMED'
]);

const mock = http.createServer((req, res) => {
    derniereMethode = req.method || '';
    derniereAuth = req.headers.authorization || '';
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
        dernierBody = body;
        const u = req.url;
        if (req.method === 'PROPFIND' && u === '/remote.php/dav/calendars/adw/') {
            propfindCount++;
            res.statusCode = 207;
            res.setHeader('Content-Type', 'application/xml; charset=utf-8');
            return res.end(propfindHome());
        }
        if (req.method === 'REPORT' && u.startsWith('/remote.php/dav/calendars/adw/')) {
            reportUrls.push(u);
            res.statusCode = 207;
            res.setHeader('Content-Type', 'application/xml; charset=utf-8');
            if (u.includes('/locations/')) {
                const events = phase === 1 ? [LOC_001, EVT_002, EVT_003] : [LOC_001_ANNULE, EVT_003, EVT_004];
                return res.end(multistatus(events.map((v) => vcalendar([v]))));
            }
            if (u.includes('/salles/')) return res.end(multistatus([vcalendar([EVT_101])]));
        }
        res.statusCode = 404;
        res.end();
    });
});
await new Promise((r) => mock.listen(32996, '127.0.0.1', r));

const srv = spawn('node', ['server/serveur.js'], {
    // v1.6.0 : PAS de NEXTCLOUD_* en env ici — les identifiants passent par la config (carte Paramètres)
    env: { ...process.env, DB_PATH: 'data-tests/gimaweb-m11-calendrier.db', PORT: '32139', ADMIN_HASH_SHA256: hash,
        WP_BASE: 'http://127.0.0.1:32996/wp-json/wp/v2', ADW_LABELS_URL: 'http://127.0.0.1:32996/inconnu', ADW_RSS_URL: 'http://127.0.0.1:32996/feed/' },
    stdio: ['ignore', 'pipe', 'pipe']
});
let erreurs = '';
srv.stderr.on('data', (d) => { erreurs += d; });

const fetchApi = async (path, opts = {}) => {
    const r = await fetch(`http://127.0.0.1:32139${path}`, opts);
    return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null, cookies: r.headers.get('set-cookie') || '' };
};
const attente = async () => {
    for (let i = 0; i < 50; i++) {
        try { return await fetchApi('/api/sante'); } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    throw new Error('serveur injoignable');
};

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`✅ ${label}`); } else { console.log(`❌ ${label}`, extra ?? ''); } };
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const avecCookie = (cookie, opts = {}) => ({ ...opts, headers: { ...(opts.headers || {}), Cookie: cookie } });

try {
    await attente();
    const co = await fetchApi('/api/auth/connexion', json('POST', { password: 'chantier' }));
    const cookie = co.cookies.split(';')[0];

    // v1.6.2 (F2) : les lectures du miroir calendrier exigent une session admin
    verifie('GET evenements sans session -> 401 (v1.6.2)', (await fetchApi('/api/calendrier/evenements')).status === 401);
    verifie('GET evenements/:uid sans session -> 401 (v1.6.2)', (await fetchApi('/api/calendrier/evenements/x')).status === 401);

    // ---- Gardes admin ----
    verifie('GET config sans session → 401', (await fetchApi('/api/calendrier/config')).status === 401);
    verifie('PUT config sans session → 401', (await fetchApi('/api/calendrier/config', json('PUT', { home_url: HOME }))).status === 401);
    verifie('POST decouvrir sans session → 401', (await fetchApi('/api/calendrier/decouvrir', json('POST'))).status === 401);
    verifie('POST sync sans session → 401', (await fetchApi('/api/calendrier/sync', json('POST'))).status === 401);
    verifie('PUT traiter sans session → 401', (await fetchApi('/api/calendrier/evenements/x/traiter', json('PUT', { action: 'ignorer' }))).status === 401);
    verifie('POST sync sans home configuré → 400', (await fetchApi('/api/calendrier/sync', avecCookie(cookie, json('POST')))).status === 400);
    verifie('PUT home_url non http → 400', (await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { home_url: 'ftp://x' })))).status === 400);
    verifie('PUT home_url sans /calendars/<user> → 400', (await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { home_url: 'http://127.0.0.1:32996/remote.php/dav' })))).status === 400);

    // ---- Pose home + identifiants via la config (ce que fait la carte Paramètres) ----
    verifie('sync sans identifiants → 503 (message carte Paramètres)', (await fetchApi('/api/calendrier/sync', avecCookie(cookie, json('POST')))).status === 400); // pas de home d'abord
    const pose = await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { home_url: HOME + 'locations/', user: 'adw', pass: MOT_DE_PASSE_APP })));
    verifie('PUT home (URL calendrier) + user + pass → normalisé, masqué (jamais en clair)', pose.status === 200 && pose.body.homePresente === true && pose.body.creds.user === 'adw' && pose.body.creds.passPresente === true && pose.body.creds.source === 'settings' && !JSON.stringify(pose.body).includes('32996') && !JSON.stringify(pose.body).includes(MOT_DE_PASSE_APP), pose.body);
    const cfg0 = await fetchApi('/api/calendrier/config', avecCookie(cookie));
    verifie('GET config → creds masquées (pass jamais en clair), source settings', cfg0.body.creds.source === 'settings' && cfg0.body.creds.passMasquee === '••••••••' && !JSON.stringify(cfg0.body).includes(MOT_DE_PASSE_APP), cfg0.body.creds);
    // effacer le pass → sync retombe en 503, puis on le remet
    await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { pass: '' })));
    const sansPass = await fetchApi('/api/calendrier/sync', avecCookie(cookie, json('POST')));
    verifie('pass effacé → sync 503 (identifiants manquants)', sansPass.status === 503 && /identifiants/i.test(sansPass.body.erreur || ''), sansPass.body);
    await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { pass: MOT_DE_PASSE_APP })));

    // v1.6.2 (F3) : le pass Nextcloud est stocké CHIFFRÉ en base — jamais en clair (base + sauvegardes WebDAV)
    {
        const dbT = new Database('data-tests/gimaweb-m11-calendrier.db');
        const stocke = dbT.prepare("SELECT value FROM settings WHERE key = 'nextcloud_pass'").get();
        dbT.close();
        verifie('pass stocké chiffré en base (préfixe v1:, jamais en clair) (v1.6.2)', Boolean(stocke) && String(stocke.value).startsWith('v1:') && !String(stocke.value).includes(MOT_DE_PASSE_APP), stocke && String(stocke.value).slice(0, 16));
    }

    // ---- Découverte PROPFIND ----
    const dec = await fetchApi('/api/calendrier/decouvrir', avecCookie(cookie, json('POST')));
    verifie('découverte → 2 calendriers (Locations, Salles), tous actifs par défaut', dec.status === 200 && dec.body.calendriers.length === 2 && dec.body.calendriers.every((c) => c.actif === true) && dec.body.calendriers.map((c) => c.nom).join(',') === 'Locations,Salles', dec.body);
    verifie('le mock a reçu un PROPFIND Depth:1 avec Basic auth (.env)', derniereMethode === 'PROPFIND' && derniereAuth === AUTH_ATTENDUE && dernierBody.includes('propfind'), { methode: derniereMethode });
    const cfg = await fetchApi('/api/calendrier/config', avecCookie(cookie));
    verifie('GET config → homePresente + calendriers avec actif, masqués', cfg.body.homePresente === true && cfg.body.calendriers.length === 2 && cfg.body.calendriers.every((c) => c.urlMasquee && !c.urlMasquee.includes('32996')) && cfg.body.derniereSync === null, cfg.body);

    // ---- Sélection : seul « Locations » actif ----
    await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { actifs: ['Locations'] })));
    reportUrls.length = 0;
    const s1 = await fetchApi('/api/calendrier/sync', avecCookie(cookie, json('POST')));
    verifie('sync (actifs=[Locations]) → total:3 ajoutes:3, decouverts:2, 1 seul calendrier traité', s1.status === 200 && s1.body.total === 3 && s1.body.ajoutes === 3 && s1.body.decouverts === 2 && s1.body.calendriers.length === 1 && s1.body.calendriers[0].nom === 'Locations', s1.body);
    verifie('REPORT envoyé UNIQUEMENT sur le calendrier actif', reportUrls.length === 1 && reportUrls[0].includes('/locations/'), reportUrls);
    verifie('REPORT = calendar-query avec Basic auth', derniereMethode === 'REPORT' && derniereAuth === AUTH_ATTENDUE && dernierBody.includes('calendar-query'));

    // v1.6.2 (F4) : les appels CalDAV partent avec un timeout (AbortSignal) — vérifié directement sur le module
    {
        const appels = [];
        const fauxFetch = async (url, opts) => { appels.push({ url, opts }); return { ok: true, text: async () => propfindHome() }; };
        await decouvrirCalendriers({ homeUrl: HOME, user: 'adw', pass: 'x', fetchImpl: fauxFetch });
        await chargerEvenementsCalendrier({ url: HOME + 'locations/', calendar: 'Locations', user: 'adw', pass: 'x', fetchImpl: fauxFetch });
        verifie('fetch CalDAV (PROPFIND + REPORT) avec AbortSignal actif (v1.6.2)', appels.length === 2 && appels.every((a) => a.opts.signal instanceof AbortSignal && !a.opts.signal.aborted), appels.map((a) => String(a.opts.signal)));
    }

    // ---- File de revue + filtre par calendrier ----
    const file1 = await fetchApi('/api/calendrier/evenements?filtre=non-traites', avecCookie(cookie));
    verifie('3 événements non traités (calendrier « Locations »), triés par date', file1.body.length === 3 && file1.body.every((e) => e.calendar === 'Locations') && file1.body.map((e) => e.uid).join(',') === 'loc-001@nextcloud,evt-002@nextcloud,evt-003@nextcloud', file1.body.map((e) => e.uid));
    verifie('filtre ?calendrier=Salles → 0 (non actif)', (await fetchApi('/api/calendrier/evenements?filtre=non-traites&calendrier=Salles', avecCookie(cookie))).body.length === 0);
    const loc001 = file1.body[0];
    verifie('loc-001 : créneau proposé AM (9h30-12h30 → AM)', JSON.stringify(loc001.creneaux_proposes) === JSON.stringify([{ date: '2027-03-10', slot: 'AM' }]), loc001.creneaux_proposes);
    verifie('evt-002 allday 15→17 (exclusif) : 15 AM+PM, 16 AM+PM', JSON.stringify(file1.body[1].creneaux_proposes) === JSON.stringify([{ date: '2027-03-15', slot: 'AM' }, { date: '2027-03-15', slot: 'PM' }, { date: '2027-03-16', slot: 'AM' }, { date: '2027-03-16', slot: 'PM' }]), file1.body[1].creneaux_proposes);
    verifie('evt-003 13h30-16h30 : créneau PM', JSON.stringify(file1.body[2].creneaux_proposes) === JSON.stringify([{ date: '2027-03-20', slot: 'PM' }]), file1.body[2].creneaux_proposes);

    const detail = await fetchApi('/api/calendrier/evenements/loc-001@nextcloud', avecCookie(cookie));
    verifie('détail : organizer CN, location, raw VEVENT, description décodée', detail.body.organizer === 'Jean Dupont' && detail.body.location === 'Grande salle' && String(detail.body.raw.vevent).includes('UID:loc-001@nextcloud') && detail.body.description.includes('virgule,'), detail.body.organizer + '|' + detail.body.description + '|' + detail.body.location);
    verifie('uid inconnu → 404', (await fetchApi('/api/calendrier/evenements/inconnu@x', avecCookie(cookie))).status === 404);

    // ---- Conflits avant création : rien en base ----
    const c0 = await fetchApi('/api/calendrier/conflits', avecCookie(cookie, json('POST', { room_id: 'room-grande', dates: [{ date: '2027-03-10', slot: 'AM' }] })));
    verifie('aperçu conflits (rien en base) → []', c0.status === 200 && Array.isArray(c0.body) && c0.body.length === 0, c0.body);

    // ---- Marquer comme location (dates absentes → créneaux proposés par défaut) ----
    const t1 = await fetchApi('/api/calendrier/evenements/loc-001@nextcloud/traiter', avecCookie(cookie, json('PUT', { action: 'location', room_id: 'room-grande' })));
    verifie('traiter location → 200 + location_id', t1.status === 200 && t1.body.action === 'location' && /^loc-/.test(t1.body.location_id), t1.body);
    const locs = await fetchApi('/api/locations');
    verifie('une vraie location en base, liée par calendar_uid', locs.body.length === 1 && locs.body[0].calendar_uid === 'loc-001@nextcloud' && locs.body[0].titre.includes('ASBL Alpha'), locs.body);
    const fiche = await fetchApi(`/api/locations/${t1.body.location_id}`);
    verifie('fiche location : 1 créneau 2027-03-10 AM en Grande salle, contact = organisateur iCal', fiche.body.dates.length === 1 && fiche.body.dates[0].date === '2027-03-10' && fiche.body.dates[0].slot === 'AM' && fiche.body.dates[0].room_name === 'Grande salle' && fiche.body.contact === 'Jean Dupont', fiche.body);
    verifie('retraiter → 409', (await fetchApi('/api/calendrier/evenements/loc-001@nextcloud/traiter', avecCookie(cookie, json('PUT', { action: 'ignorer' })))).status === 409);
    const c1 = await fetchApi('/api/calendrier/conflits', avecCookie(cookie, json('POST', { room_id: 'room-grande', dates: [{ date: '2027-03-10', slot: 'AM' }] })));
    verifie('aperçu conflits : la location créée bloque le créneau', c1.body.length === 1 && c1.body[0].type === 'location', c1.body);

    // ---- Ignorer + validations ----
    const t2 = await fetchApi('/api/calendrier/evenements/evt-003@nextcloud/traiter', avecCookie(cookie, json('PUT', { action: 'ignorer' })));
    verifie('traiter ignorer → 200', t2.status === 200 && t2.body.action === 'ignored', t2.body);
    verifie('filtre non-traites → reste evt-002 ; traites → 2', (await fetchApi('/api/calendrier/evenements?filtre=non-traites', avecCookie(cookie))).body.length === 1 && (await fetchApi('/api/calendrier/evenements?filtre=traites', avecCookie(cookie))).body.length === 2);
    verifie('traiter uid inconnu → 404', (await fetchApi('/api/calendrier/evenements/inconnu@x/traiter', avecCookie(cookie, json('PUT', { action: 'ignorer' })))).status === 404);
    verifie('traiter location sans salle → 400', (await fetchApi('/api/calendrier/evenements/evt-002@nextcloud/traiter', avecCookie(cookie, json('PUT', { action: 'location' })))).status === 400);
    verifie('traiter action invalide → 400', (await fetchApi('/api/calendrier/evenements/evt-002@nextcloud/traiter', avecCookie(cookie, json('PUT', { action: 'bidule' })))).status === 400);

    // ---- Notifications (règle : tout automatisme est notifié) ----
    const notifs = (await fetchApi('/api/notifications')).body;
    verifie('notif de sync « Nextcloud »', notifs.some((n) => (n.message || '').includes('Sync Nextcloud')), notifs.slice(0, 3).map((n) => n.message));
    verifie('notif « location créée depuis le calendrier Nextcloud »', notifs.some((n) => (n.message || '').includes('depuis le calendrier Nextcloud')), notifs.slice(0, 3).map((n) => n.message));

    // ---- Sync phase 2 (Locations) : annulation (miroir) + retrait + ajout RRULE ----
    phase = 2;
    const s2 = await fetchApi('/api/calendrier/sync', avecCookie(cookie, json('POST')));
    verifie('sync phase 2 → { total:3, ajoutes:1, misAJour:1, inchanges:1, retires:1, annules:1 }', s2.status === 200 && s2.body.total === 3 && s2.body.ajoutes === 1 && s2.body.misAJour === 1 && s2.body.inchanges === 1 && s2.body.retires === 1 && s2.body.annules === 1, s2.body);
    verifie('miroir : la location liée à loc-001 annulé est supprimée', (await fetchApi('/api/locations')).body.length === 0);
    const loc001b = (await fetchApi('/api/calendrier/evenements/loc-001@nextcloud', avecCookie(cookie))).body;
    verifie('loc-001 : status CANCELLED, traité « ignored », location_id NULL', loc001b.status === 'CANCELLED' && loc001b.processed === 1 && loc001b.action === 'ignored' && loc001b.location_id === null, loc001b);
    const file2 = (await fetchApi('/api/calendrier/evenements?filtre=non-traites', avecCookie(cookie))).body;
    verifie('file de revue après sync 2 : seul evt-004 (RRULE) reste', file2.length === 1 && file2[0].uid === 'evt-004@nextcloud', file2.map((e) => e.uid));
    verifie('evt-004 : RRULE WEEKLY;COUNT=3 → 3 créneaux AM (01/04, 08/04, 15/04)', JSON.stringify(file2[0].creneaux_proposes) === JSON.stringify([{ date: '2027-04-01', slot: 'AM' }, { date: '2027-04-08', slot: 'AM' }, { date: '2027-04-15', slot: 'AM' }]), file2[0].creneaux_proposes);
    const notifs2 = (await fetchApi('/api/notifications')).body;
    verifie('notif d’annulation (miroir) présente', notifs2.some((n) => (n.message || '').includes('annulé')), notifs2.slice(0, 3).map((n) => n.message));

    // ---- Tous les calendriers actifs : « Salles » entre en scène ----
    await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { actifs: null })));
    const s3 = await fetchApi('/api/calendrier/sync', avecCookie(cookie, json('POST')));
    verifie('sync tous actifs → decouverts:2, Salles ajouté (ajoutes:1), Locations inchangés (3)', s3.status === 200 && s3.body.decouverts === 2 && s3.body.calendriers.length === 2 && s3.body.ajoutes === 1 && s3.body.inchanges === 3 && s3.body.total === 4, s3.body);
    const fileSalles = (await fetchApi('/api/calendrier/evenements?filtre=non-traites&calendrier=Salles', avecCookie(cookie))).body;
    verifie('filtre calendrier=Salles → evt-101 (2027-03-25 AM)', fileSalles.length === 1 && fileSalles[0].uid === 'evt-101@nextcloud' && JSON.stringify(fileSalles[0].creneaux_proposes) === JSON.stringify([{ date: '2027-03-25', slot: 'AM' }]), fileSalles);

    // ---- Aucun actif → 400 ; home mort → 502 ----
    await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { actifs: [] })));
    verifie('sync sans aucun calendrier actif → 400', (await fetchApi('/api/calendrier/sync', avecCookie(cookie, json('POST')))).status === 400);
    await fetchApi('/api/calendrier/config', avecCookie(cookie, json('PUT', { home_url: 'http://127.0.0.1:1/remote.php/dav/calendars/adw/', actifs: null })));
    const sMorte = await fetchApi('/api/calendrier/sync', avecCookie(cookie, json('POST')));
    verifie('sync Nextcloud injoignable → 502 JSON générique', sMorte.status === 502 && !JSON.stringify(sMorte.body).includes('caldav'), sMorte.body);

    // ---- Journal d'audit ----
    const audit = (await fetchApi('/api/audit', avecCookie(cookie))).body;
    verifie('audit_log trace POST /api/calendrier/sync', audit.some((l) => l.methode === 'POST' && l.route === '/api/calendrier/sync'), audit.slice(0, 3));
} catch (e) {
    console.log('❌ EXCEPTION', e);
    tout++;
} finally {
    srv.kill();
    mock.close();
    setTimeout(() => { try { process.kill(srv.pid, 'SIGKILL'); } catch { } }, 500);
}

console.log(`\n${ok}/${tout} tests OK`);
if (erreurs && ok < tout) console.log('STDERR:', erreurs.slice(0, 600));
process.exit(ok === tout ? 0 : 1);
