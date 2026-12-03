// Gimaweb — client CalDAV Nextcloud (LECTURE SEULE) + parseur iCal minimal, sans dépendance
// (même esprit que mec.js : regex/texte, zéro package ajouté).
// Source : REPORT calendar-query sur l'URL du calendrier, posée via la carte Paramètres
// (table settings `nextcloud_caldav_url` + `nextcloud_calendar`). Identifiants en Basic auth :
// NEXTCLOUD_USER / NEXTCLOUD_PASS (.env — mêmes credentials que l'export WebDAV de la sauvegarde).
// Le serveur ne pousse JAMAIS vers Nextcloud (décision figée pull-only) : ce module ne fait que lire.
import crypto from 'crypto';

const TZ_PAR_DEFAUT = 'Europe/Brussels'; // l'Atelier est à Saint-Gilles ; TZID iCal souvent omis
const LIMITE_OCCURRENCES = 200;          // expansion RRULE (garde-fou)
const LIMITE_CRENEAUX = 400;             // même plafond que la validation des locations

// ---- iCal : dépliage des lignes (RFC 5545 §3.1 : CRLF + espace/tab = continuation) ----
export function deplierLignes(texte) {
    return String(texte || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');
}

// Décodage des échappements texte iCal (\n \, \; \\)
function decoderTexte(v) {
    return String(v ?? '')
        .replace(/\\n/gi, '\n')
        .replace(/\\,/g, ',')
        .replace(/\\;/g, ';')
        .replace(/\\\\/g, '\\');
}

// Décalage (minutes) d'une TZID à un instant wall-time donné, calculé via Intl (pas de lib externe).
function decalageMinutes(tzid, y, mo, d, h, mi) {
    const cible = Date.UTC(y, mo - 1, d, h, mi);
    let guess = cible;
    let off = 0;
    for (let i = 0; i < 2; i++) {
        let fmt;
        try {
            fmt = new Intl.DateTimeFormat('en-US', { timeZone: tzid, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
        } catch { return 0; }
        const p = {};
        for (const part of fmt.formatToParts(new Date(guess))) p[part.type] = part.value;
        const wallAsUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute));
        off = (wallAsUtc - guess) / 60000;
        guess = cible - off * 60000;
    }
    return off;
}

// Heure wall (Europe/Brussels) d'un ISO UTC — pour dériver date/créneau local côté affichage.
export function localDepuisIso(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const p = {};
    for (const part of new Intl.DateTimeFormat('en-US', { timeZone: TZ_PAR_DEFAUT, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d)) p[part.type] = part.value;
    return { date: `${p.year}-${p.month}-${p.day}`, heure: Number(p.hour) % 24, minute: Number(p.minute) };
}

// Parse une valeur de date iCal : { iso (UTC), allday, local: { date, heure, minute } }
export function parseDateIcal(valeur, params = {}) {
    const v = String(valeur || '').trim();
    const mDate = v.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (mDate || String(params.VALUE || '').toUpperCase() === 'DATE') {
        const y = +mDate[1], mo = +mDate[2], d = +mDate[3];
        return { iso: new Date(Date.UTC(y, mo - 1, d)).toISOString(), allday: true, local: { date: `${mDate[1]}-${mDate[2]}-${mDate[3]}`, heure: 0, minute: 0 } };
    }
    const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5];
    const local = { date: `${m[1]}-${m[2]}-${m[3]}`, heure: h, minute: mi };
    let utc;
    if (m[7] === 'Z') {
        utc = Date.UTC(y, mo - 1, d, h, mi);
    } else {
        const tzid = String(params.TZID || TZ_PAR_DEFAUT);
        utc = Date.UTC(y, mo - 1, d, h, mi) - decalageMinutes(tzid, y, mo, d, h, mi) * 60000;
    }
    return { iso: new Date(utc).toISOString(), allday: false, local };
}

// Parse une ligne de propriété iCal : NOM;PARAM=VAL;PARAM2="v":valeur
function parseLigne(ligne) {
    // un ':' peut apparaître dans une valeur quotée de paramètre — on cherche le ':' hors quotes
    let idx = -1;
    let inQuotes = false;
    for (let i = 0; i < ligne.length; i++) {
        const c = ligne[i];
        if (c === '"') inQuotes = !inQuotes;
        else if (c === ':' && !inQuotes) { idx = i; break; }
    }
    if (idx < 0) return null;
    const head = ligne.slice(0, idx);
    const valeur = ligne.slice(idx + 1);
    const segs = head.split(';');
    const nom = segs[0].toUpperCase();
    const params = {};
    for (let i = 1; i < segs.length; i++) {
        const eq = segs[i].indexOf('=');
        if (eq > 0) params[segs[i].slice(0, eq).toUpperCase()] = segs[i].slice(eq + 1).replace(/^"|"$/g, '');
    }
    return { nom, params, valeur };
}

// Parse un bloc VEVENT (lignes déjà dépliées) → objet événement + texte brut (pour le hash/raw)
export function parserVevent(bloc) {
    const props = [];
    for (const ligne of String(bloc || '').split('\n')) {
        if (!ligne.trim()) continue;
        const p = parseLigne(ligne);
        if (p) props.push(p);
    }
    const get = (nom) => props.find((p) => p.nom === nom) || null;
    const getAll = (nom) => props.filter((p) => p.nom === nom);
    const uid = get('UID');
    if (!uid) return null;
    const dtstart = parseDateIcal(get('DTSTART')?.valeur, get('DTSTART')?.params || {});
    const dtendRaw = get('DTEND');
    let dtend = dtendRaw ? parseDateIcal(dtendRaw.valeur, dtendRaw.params || {}) : null;
    // DTEND absent : durée par défaut 1h (timed) ; allday sans DTEND = 1 jour
    if (!dtend && dtstart) {
        const base = new Date(dtstart.iso).getTime();
        const duree = dtstart.allday ? 24 * 3600 * 1000 : 3600 * 1000;
        dtend = { iso: new Date(base + duree).toISOString(), allday: dtstart.allday, local: null };
    }
    const org = get('ORGANIZER');
    return {
        uid: String(uid.valeur).trim(),
        summary: decoderTexte(get('SUMMARY')?.valeur),
        description: decoderTexte(get('DESCRIPTION')?.valeur),
        location: decoderTexte(get('LOCATION')?.valeur),
        organizer: org ? (org.params.CN || decoderTexte(org.valeur).replace(/^mailto:/i, '')) : '',
        dtstart,
        dtend,
        allday: dtstart ? (dtstart.allday ? 1 : 0) : 0,
        rrule: get('RRULE')?.valeur || '',
        status: String(get('STATUS')?.valeur || 'CONFIRMED').toUpperCase(),
        exdates: getAll('EXDATE').map((p) => p.valeur),
        raw: bloc,
        hash: crypto.createHash('sha256').update(bloc, 'utf8').digest('hex')
    };
}

export function parserIcal(texte) {
    const lignes = deplierLignes(texte);
    const events = [];
    for (const m of lignes.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || []) {
        const ev = parserVevent(m.replace(/^BEGIN:VEVENT\n?/, '').replace(/\n?END:VEVENT$/, ''));
        if (ev) events.push(ev);
    }
    return events;
}

// ---- Découverte des calendriers : normalisation du "home" + PROPFIND Depth:1 ----
// La carte Paramètres accepte l'URL CalDAV d'UN calendrier (…/remote.php/dav/calendars/<user>/<cal>/)
// ou directement le home (…/remote.php/dav/calendars/<user>/) — on normalise en home.
export function normaliserHomeCalendriers(url) {
    let u;
    try { u = new URL(String(url || '').trim()); } catch { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    let path = u.pathname.replace(/\/+$/, '');
    const m = path.match(/^(.*\/calendars\/[^/]+)\/[^/]+$/);
    if (m) path = m[1];
    if (!/\/calendars\/[^/]+$/.test(path)) return null;
    return `${u.origin}${path}/`;
}

// Extrait les calendriers (enfants directs du home, resourcetype calendar) d'un multistatus PROPFIND
export function extraireCalendriersMultistatus(xml, homeUrl) {
    const home = new URL(homeUrl);
    const homePath = home.pathname.replace(/\/+$/, '') + '/';
    const out = [];
    for (const bloc of String(xml || '').match(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/g) || []) {
        const href = bloc.match(/<(?:[\w-]+:)?href[^>]*>([^<]*)<\/(?:[\w-]+:)?href>/)?.[1] || '';
        if (!/<(?:[\w-]+:)?calendar\s*\/>/.test(bloc)) continue; // resourcetype doit contenir <C:calendar/>
        let abs;
        try { abs = new URL(href, homeUrl); } catch { continue; }
        if (abs.origin !== home.origin) continue;
        const p = abs.pathname.replace(/\/+$/, '');
        if (!p.startsWith(homePath)) continue;
        const reste = p.slice(homePath.length);
        if (!reste || reste.includes('/')) continue; // enfant direct uniquement
        let nom = bloc.match(/<(?:[\w-]+:)?displayname[^>]*>([^<]*)<\/(?:[\w-]+:)?displayname>/)?.[1]?.trim() || '';
        try { nom = nom ? decodeURIComponent(nom) : decodeURIComponent(reste); } catch { nom = nom || reste; }
        out.push({ nom: nom || reste, url: abs.origin + p + '/' });
    }
    return out;
}

const CORPS_PROPFIND = `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:prop><D:displayname/><D:resourcetype/></D:prop></D:propfind>`;

// Liste tous les calendriers du compte (home = …/remote.php/dav/calendars/<user>/)
export async function decouvrirCalendriers({ homeUrl, user = '', pass = '', fetchImpl = fetch }) {
    if (!homeUrl) throw new Error('caldav_home_absente');
    const entetes = {
        Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`, 'utf8').toString('base64'),
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8',
        Accept: 'application/xml, text/xml'
    };
    // v1.6.2 (F4) : timeout 15 s — un Nextcloud qui pend ne bloque plus la requête indéfiniment
    const res = await fetchImpl(homeUrl, { method: 'PROPFIND', headers: entetes, body: CORPS_PROPFIND, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`caldav_http_${res.status}`);
    return extraireCalendriersMultistatus(await res.text(), homeUrl);
}

// ---- CalDAV : REPORT calendar-query → multistatus XML → VEVENTs ----
export function extraireReponsesMultistatus(xml) {
    const reponses = [];
    for (const bloc of String(xml || '').match(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/g) || []) {
        const href = bloc.match(/<(?:[\w-]+:)?href[^>]*>([^<]*)<\//)?.[1] || '';
        const data = bloc.match(/<(?:[\w-]+:)?calendar-data[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?calendar-data>/)?.[1] || '';
        const ical = data.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
        if (ical.includes('BEGIN:VEVENT')) reponses.push({ href, ical });
    }
    return reponses;
}

const CORPS_REPORT = `<?xml version="1.0" encoding="utf-8"?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop><D:getetag/><C:calendar-data/></D:prop>
  <C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"/></C:comp-filter></C:filter>
</C:calendar-query>`;

// Lit TOUS les événements du calendrier (pas de filtre de période : la table garde l'historique,
// la file de revue filtre côté API). Retourne les VEVENTs parsés + nom de calendrier + hash.
export async function chargerEvenementsCalendrier({ url, calendar = '', user = '', pass = '', fetchImpl = fetch }) {
    if (!url) throw new Error('caldav_url_absente');
    const entetes = {
        Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`, 'utf8').toString('base64'),
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8',
        Accept: 'application/xml, text/xml'
    };
    // v1.6.2 (F4) : timeout 15 s, idem
    const res = await fetchImpl(url, { method: 'REPORT', headers: entetes, body: CORPS_REPORT, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`caldav_http_${res.status}`);
    const xml = await res.text();
    const events = [];
    for (const { ical } of extraireReponsesMultistatus(xml)) {
        for (const ev of parserIcal(ical)) {
            events.push({ ...ev, calendar });
        }
    }
    return events;
}

// ---- Dérivation des créneaux AM/PM (grille des salles : AM 9h30-12h30 / PM 13h30-16h30) ----
const AM = [9 * 60 + 30, 12 * 60 + 30];
const PM = [13 * 60 + 30, 16 * 60 + 30];
const chevauche = (a1, a2, b1, b2) => a1 < b2 && a2 > b1;

function creneauxJour(jourDebutMin, jourFinMin, allday) {
    if (allday) return ['AM', 'PM'];
    const slots = [];
    if (chevauche(jourDebutMin, jourFinMin, AM[0], AM[1])) slots.push('AM');
    if (chevauche(jourDebutMin, jourFinMin, PM[0], PM[1])) slots.push('PM');
    if (!slots.length) slots.push(jourDebutMin < 12 * 60 ? 'AM' : 'PM'); // hors grille (soir…) : créneau le plus proche
    return slots;
}

// Expansion simple des récurrences (FREQ=DAILY|WEEKLY, INTERVAL, COUNT, UNTIL — BYDAY ignoré en v1,
// le RRULE brut reste dans raw). Retourne une liste d'occurrences { startLocal, endLocal, allday }.
export function developperRecurrence(ev) {
    const base = [];
    if (ev.dtstart) base.push({ start: ev.dtstart.local, end: ev.dtend && ev.dtend.local, allday: !!ev.allday });
    const rr = String(ev.rrule || '').trim();
    if (!rr || !ev.dtstart || !ev.dtstart.local) return base;
    const params = {};
    for (const seg of rr.split(';')) {
        const eq = seg.indexOf('=');
        if (eq > 0) params[seg.slice(0, eq).toUpperCase()] = seg.slice(eq + 1);
    }
    const freq = String(params.FREQ || '').toUpperCase();
    if (!['DAILY', 'WEEKLY'].includes(freq)) return base;
    const intervalle = Math.max(1, parseInt(params.INTERVAL || '1', 10) || 1);
    const count = params.COUNT ? parseInt(params.COUNT, 10) : null;
    const until = params.UNTIL ? params.UNTIL.slice(0, 8) : null;
    const dureeMs = ev.dtend ? (new Date(ev.dtend.iso) - new Date(ev.dtstart.iso)) : 3600 * 1000;
    const stepJours = freq === 'DAILY' ? intervalle : 7 * intervalle;
    const exdates = new Set((ev.exdates || []).map((d) => d.slice(0, 8).replace(/[^0-9]/g, '')));
    const out = [...base];
    let cur = new Date(ev.dtstart.iso).getTime();
    for (let i = 0; i < LIMITE_OCCURRENCES; i++) {
        cur += stepJours * 24 * 3600 * 1000;
        const d = new Date(cur);
        const key = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
        if (until && key > until) break;
        if (exdates.has(key)) continue;
        if (count && out.length >= count) break;
        const endLocal = ev.dtend && ev.dtend.local
            ? { date: localDepuisIso(new Date(cur + dureeMs).toISOString()).date, heure: localDepuisIso(new Date(cur + dureeMs).toISOString()).heure, minute: localDepuisIso(new Date(cur + dureeMs).toISOString()).minute }
            : null;
        out.push({ start: localDepuisIso(new Date(cur).toISOString()), end: endLocal, allday: !!ev.allday });
    }
    return out.slice(0, LIMITE_OCCURRENCES);
}

// Créneaux proposés pour transformer l'événement en location : [{ date: AAAA-MM-JJ, slot: AM|PM }]
export function creneauxProposes(ev) {
    if (!ev.dtstart) return [];
    const occ = developperRecurrence(ev);
    const vus = new Map(); // date|slot -> true (dédup)
    const out = [];
    for (const o of occ) {
        const start = o.start || localDepuisIso(ev.dtstart.iso);
        if (!start) continue;
        let end = o.end;
        if (!end && ev.dtend) end = localDepuisIso(ev.dtend.iso);
        const dateFin = (end && end.date) || start.date;
        const allday = !!ev.allday;
        // un jour allday en iCal a un DTEND EXCLUSIF : dernier jour = veille
        let dernier = dateFin;
        if (allday && ev.dtend && dateFin > start.date) {
            dernier = new Date(new Date(`${dateFin}T00:00:00Z`).getTime() - 24 * 3600 * 1000).toISOString().slice(0, 10);
        }
        const d0 = new Date(`${start.date}T00:00:00Z`);
        const d1 = new Date(`${dernier}T00:00:00Z`);
        for (let d = new Date(d0); d <= d1 && out.length < LIMITE_CRENEAUX; d.setUTCDate(d.getUTCDate() + 1)) {
            const dateStr = d.toISOString().slice(0, 10);
            const debutMin = (dateStr === start.date && !allday) ? start.heure * 60 + start.minute : 0;
            const finMin = (dateStr === dateFin && end && !allday) ? end.heure * 60 + end.minute : 24 * 60;
            for (const slot of creneauxJour(debutMin, finMin, allday)) {
                const cle = `${dateStr}|${slot}`;
                if (!vus.has(cle)) { vus.set(cle, true); out.push({ date: dateStr, slot }); }
            }
        }
    }
    return out.sort((a, b) => (a.date + a.slot).localeCompare(b.date + b.slot));
}
