// Gimaweb — import MANUEL des réservations du site (export CSV MEC « Bookings »),
// tant que le plugin WP n'est pas déployé et que le pull auto est indisponible.
//
// Format vu sur le vrai export (atelierduweb.be, admin MEC → Bookings → Export CSV) :
//   - BOM UTF-8, séparateur « , », guillemets doubles, CRLF, lignes vides en fin de fichier
//   - 32 colonnes FR : ID, Événement, Date et heure de début/fin, Lieu, Date de commande,
//     Billets, Seats, ID de transaction, Prix total, Passerelle, Nom, Email, Variation…,
//     Confirmation, Vérification, …, puis les champs perso du participant
//     (Nom et Prénom, Email, Numéro de membre (Optionnel), Date de naissance, Adresse…).
//   - ⚠️ le bloc « champs perso » peut être DÉCALÉ d'une colonne (constaté sur le vrai export :
//     une adresse dans « Numéro de membre ») → la garde de format member_no (v1.6.8) est
//     appliquée : seul « ADW-1234 » / « 1234 » est retenu, jamais du texte libre.
//   - le CSV ne contient PAS l'event_id MEC, seulement le TITRE de l'événement → résolution
//     par titre normalisé + date d'occurrence (formation_dates) contre les formations
//     déjà syncées. Sans correspondance → ligne gardée mais signalée (nonResolus).
//   - ID = id de réservation MEC (clé naturelle bookings_remote.id) → import IDEMPOTENT :
//     ré-importer le même export ne crée aucun doublon (maj seulement).
import fs from 'fs';
import { TextDecoder } from 'util'; // global Node 22, importé pour le lint
import { normaliserTitre } from './api-formations.js';
import { appliquerUpsert, appliquerMiroir, autoTraiterCertains, inscrireDuBooking, remplirChampsVidesMembre, datesPossibles } from './bookings-core.js';
export { datesPossibles }; // ré-exporté : les tests m13 l'importent d'ici

// ---- Parseur CSV zéro-dep (BOM, guillemets, CRLF, séparateur auto) ----
// v1.6.16 : les exports Excel FR utilisent souvent « ; » (voire une ligne de titre
// avant l'en-tête, ou un encodage Windows-1252) — on détecte le séparateur au lieu
// d'imposer « , » (sinon : « colonne 'ID' introuvable »).
export function detecterSeparateur(texte) {
    const lignes = String(texte || '').split(/\r\n|\r|\n/).filter((l) => l.trim() !== '').slice(0, 10);
    let best = ',', bestScore = 0;
    for (const sep of [',', ';', '\t', '|']) {
        let total = 0, min = Infinity, max = 0;
        for (const l of lignes) {
            let n = 0, inQ = false;
            for (let i = 0; i < l.length; i++) {
                const c = l[i];
                if (c === '"') { if (inQ && l[i + 1] === '"') i++; else inQ = !inQ; }
                else if (!inQ && c === sep) n++;
            }
            total += n; if (n < min) min = n; if (n > max) max = n;
        }
        const cols = lignes.length ? total / lignes.length : 0;
        const score = cols >= 2 ? cols - (max - min) * 0.5 : 0; // pénalise un séparateur incohérent
        if (score > bestScore) { bestScore = score; best = sep; }
    }
    return best;
}

// Lit un fichier CSV en sniffant l'encodage : UTF-8 strict d'abord, sinon Windows-1252
// (les « CSV » d'Excel FR sont souvent en 1252 — sinon les accents deviennent illisibles).
export function lireCsvFichier(chemin) {
    const buf = fs.readFileSync(chemin);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch { return buf.toString('latin1'); }
}

export function parserCsv(texte, separateur) {
    const sep = separateur || detecterSeparateur(texte);
    const t = String(texte || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [], cur = '', inQ = false;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (inQ) {
            if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
            else cur += c;
        } else if (c === '"') inQ = true;
        else if (c === sep) { row.push(cur); cur = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && t[i + 1] === '\n') i++;
            row.push(cur); cur = ''; rows.push(row); row = [];
        } else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
}

const normHeader = (h) => String(h || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const GARDE_MEMBER_NO = /^\s*(?:adw[\s-]*)?(\d{3,})\s*$/i; // identique à bookings-core (v1.6.8)

// Date US « M/D/YY H:MM » (ex. « 1/20/27 9:29 » = 20 janv. 2027 — MEC exporte en M/D/Y)
function parseDateUs(v) {
    const brut = String(v || '').trim();
    // v1.6.24 : format ISO « 2027-01-20 09:30:00 » (vrai export MEC récent)
    const iso = brut.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2})[:hH](\d{2})(?::\d{2})?)?/);
    if (iso) {
        const [, y, mo, jo, h, mi] = iso;
        const p2 = (n) => String(n).padStart(2, '0');
        return { date: `${y}-${mo}-${jo}`, time: h ? `${p2(Number(h))}:${mi}` : '00:00' };
    }
    // v1.6.20 : heure optionnelle (« 05/01/2027 » seul doit parser aussi)
    const m = brut.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2})[:hH](\d{2}))?/);
    if (!m) return null;
    let [, mo, jo, an, h, mi] = m;
    let month = Number(mo), day = Number(jo);
    if (month > 12 && day <= 12) { const t = month; month = day; day = t; } // défensif D/M
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    let year = Number(an); if (year < 100) year += 2000;
    const p2 = (n) => String(n).padStart(2, '0');
    return { date: `${year}-${p2(month)}-${p2(day)}`, time: h ? `${p2(Number(h))}:${mi}` : '00:00' };
}

const mapStatutCsv = (s) => {
    const n = normHeader(s);
    if (!n) return 'CONFIRMED';
    if (/^confirm/.test(n)) return 'CONFIRMED';
    if (/attente|pending/.test(n)) return 'PENDING';
    if (/annul|cancel|trash|rejet|refus/.test(n)) return 'CANCELED';
    return String(s).trim().toUpperCase();
};

// ---- Export MEC « Bookings » → lignes normalisées ----
// v1.6.16 : en-tête détecté (1re ligne d'au moins 5 colonnes — saute une éventuelle ligne
// de titre), alias FR/EN, colonne « Event ID » utilisée directement si présente (sinon
// résolution par titre + date d'occurrence). L'erreur liste les colonnes détectées.
// v1.6.18 : champs perso du participant remplis dans le formulaire MEC du site
// (bloc « reg » de l'export) — exploités pour pré-remplir/mettre à jour la fiche membre.
// /!\ 'status'/'statut' ambigu : la colonne Confirmation est prise par ALIAS.conf,
// on exclut son index pour le statut social. Les placeholders '-'/'---' = vide.
const ALIAS_REG = {
    naissance: ['date de naissance', 'birthdate', 'birth date', 'date naissance', 'dob'],
    adresse: ['adresse postale', 'adresse', 'address', 'rue', 'street'],
    cp: ['code postal', 'postal code', 'zip', 'cp'],
    tel: ['telephone', 'tel', 'phone', 'gsm', 'mobile', 'portable'],
    genre: ['genre', 'sexe', 'gender'],
    statut: ['statut', 'statut social', 'social status', 'situation']
};
const PLACEHOLDER = /^\s*-{1,}\s*$/;
const valReg = (r, i) => {
    if (i < 0) return '';
    const v = String(r[i] ?? '').trim();
    return PLACEHOLDER.test(v) ? '' : v;
};

const ALIAS = {
    event: ['evenement', 'event', 'titre', 'title'],
    eventId: ['event id', 'event_id', 'id event', 'id evenement', 'id de l evenement'],
    debut: ['date et heure de debut', 'start date', 'date de debut', 'debut'],
    commande: ['date de commande', 'order date', 'date de creation', 'created'],
    nom: ['nom', 'name', 'nom et prenom', 'full name'],
    email: ['email', 'e-mail', 'courriel'],
    conf: ['confirmation', 'status', 'statut'],
    type: ['type']
};
// n° de réservation sans alias exact (exclut « ID de transaction »)
const RE_ID = /^(booking[ _-]?id|id[ _-]?(de )?reservation|n[°o]\s*(de )?reservation)/;

export function parserExportMecBookings(texte) {
    const sep = detecterSeparateur(texte);
    const rows = parserCsv(texte, sep);
    if (!rows.length) return [];
    // ligne d'en-tête = 1re ligne d'au moins 5 colonnes (saute titre/ligne vide)
    const hi = rows.findIndex((r) => r.length >= 5);
    if (hi < 0) {
        const ap = rows.slice(0, 2).map((r) => JSON.stringify(r.join(' | ').slice(0, 120))).join(' ;; ');
        throw new Error(`en-tête CSV introuvable (séparateur détecté : ${JSON.stringify(sep)}) — début du fichier : ${ap}`);
    }
    const header = rows[hi].map(normHeader);
    const col = (aliases) => header.findIndex((h) => aliases.includes(h));
    const iID = header.findIndex((h) => h === 'id') >= 0 ? header.findIndex((h) => h === 'id') : header.findIndex((h) => RE_ID.test(h) && !/transaction/.test(h));
    if (iID < 0) {
        throw new Error(`colonne 'ID' introuvable — colonnes détectées (${header.length}, séparateur ${JSON.stringify(sep)}) : ${rows[hi].slice(0, 15).join(' | ')}${header.length > 15 ? ' …' : ''} — export MEC « Bookings » attendu`);
    }
    const iEvent = col(ALIAS.event);
    const iEventId = col(ALIAS.eventId);
    const iDebut = col(ALIAS.debut);
    const iCommande = col(ALIAS.commande);
    const iNom = col(ALIAS.nom);
    const iEmail = header.findIndex((h) => ALIAS.email.includes(h)); // 1re colonne email = acheteur
    // v1.6.18 : 'confirmation'/'status' prioritaires ; 'statut' en repli SEULEMENT si rien d'autre
    // (sinon la colonne « Statut » du bloc perso serait prise pour la confirmation)
    let iConf = header.findIndex((h) => ['confirmation', 'status'].includes(h));
    if (iConf < 0) iConf = header.findIndex((h) => h === 'statut');
    const iMembre = header.findIndex((h) => /membre/.test(h));
    const iType = col(ALIAS.type);
    // v1.6.18 : index des champs perso (en excluant la colonne Confirmation pour 'statut')
    const iReg = {};
    for (const k of Object.keys(ALIAS_REG)) {
        iReg[k] = header.findIndex((h, i) => ALIAS_REG[k].includes(h) && i !== iConf);
    }
    const out = [];
    for (const r of rows.slice(hi + 1)) {
        const id = String(r[iID] || '').trim();
        if (!id) continue; // lignes vides de fin d'export
        const type = iType >= 0 ? String(r[iType] || '').trim().toLowerCase() : 'booking';
        if (type && type !== 'booking') continue; // autres types de lignes MEC
        const nom = String(r[iNom] || '').trim();
        const parts = nom.split(/\s+/);
        const debut = parseDateUs(iDebut >= 0 ? r[iDebut] : '');
        const commande = parseDateUs(iCommande >= 0 ? r[iCommande] : '');
        const brutMembre = iMembre >= 0 ? String(r[iMembre] || '').trim() : '';
        const mNo = brutMembre.match(GARDE_MEMBER_NO);
        const evIdRaw = iEventId >= 0 ? String(r[iEventId] || '').trim() : '';
        out.push({
            id,
            event_title: iEvent >= 0 ? String(r[iEvent] || '').trim() : '',
            event_id_direct: /^\d+$/.test(evIdRaw) ? evIdRaw : '',
            date_occ: debut ? debut.date : '',
            dates_occ: datesPossibles(iDebut >= 0 ? r[iDebut] : ''),
            date_brute: iDebut >= 0 ? String(r[iDebut] ?? '').trim() : '', // v1.6.20 : cellule brute (même vide)
            colonneDate: iDebut >= 0, // v1.6.20 : le CSV a une colonne « Date et heure de début »
            passee: (() => { const ds = datesPossibles(iDebut >= 0 ? r[iDebut] : ''); const today = new Date().toISOString().slice(0, 10); return ds.length > 0 && ds.every((d) => d < today); })(), // v1.6.21 : date passée = vieille résa (event hors fenêtre)
            member_no: mNo ? Number(mNo[1]) : null,
            member_no_brut: brutMembre && !mNo ? brutMembre : '',
            first_name: parts.shift() || '',
            last_name: parts.join(' '),
            email: iEmail >= 0 ? String(r[iEmail] || '').trim() : '',
            booked_at: commande ? `${commande.date} ${commande.time}:00` : (debut ? `${debut.date} ${debut.time}:00` : ''),
            status: mapStatutCsv(iConf >= 0 ? r[iConf] : ''),
            reg: {
                naissance: valReg(r, iReg.naissance),
                adresse: valReg(r, iReg.adresse),
                cp: valReg(r, iReg.cp),
                tel: valReg(r, iReg.tel),
                genre: valReg(r, iReg.genre),
                statut: valReg(r, iReg.statut)
            }
        });
    }
    out.separateur = sep;
    out.header = rows[hi];
    return out;
}

// ---- Résolution titre d'événement → event_id MEC des formations syncées ----
// v1.6.17 : STRICTE par date. La colonne « Date et heure de début » du CSV est comparée aux
// formation_dates (et start_date) des formations du MÊME titre, en essayant chaque
// interprétation de la date (M/D ou D/M). Plusieurs modules peuvent porter le même titre
// (« Je débute en informatique » existe en oct. 2026 ET janv. 2027) : si la date ne correspond
// à AUCUNE formation du titre → NON résolu (null → file de revue + rapport nonResolus),
// JAMAIS de repli sur la plus récente (sinon toutes les résa du titre s'empilent sur la
// mauvaise formation : 29 résas vues pour 8 réelles). Repli « plus récente » seulement quand
// le CSV n'a aucune date.
export function resoudreEventId(db, { event_title, date_occ, dates_occ, date_brute, colonneDate }) {
    const cible = normaliserTitre(event_title || '');
    if (!cible) return null;
    const cands = db.prepare('SELECT id, event_id, title, start_date FROM formations').all()
        .filter((f) => normaliserTitre(f.title) === cible);
    if (!cands.length) return null;
    const dates = (Array.isArray(dates_occ) && dates_occ.length ? dates_occ : (date_occ ? [date_occ] : [])).filter(Boolean);
    // v1.6.20+ : STRICT quand le CSV a une colonne « Date et heure de début » (même cellule vide)
    // → plus JAMAIS de repli « formation la plus récente » (sinon pile-up 29-pour-8).
    // Repli « plus récent » seulement si le CSV n'a AUCUNE colonne date (export dégradé).
    const strict = colonneDate === true || Boolean(date_brute) || dates.length > 0;
    if (!strict) {
        cands.sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
        return String(cands[0].event_id);
    }
    if (!dates.length) return null; // colonne date là mais cellule vide/illisible → non résolu
    const ph = cands.map(() => '?').join(', ');
    const drows = db.prepare(`SELECT formation_id, date FROM formation_dates WHERE formation_id IN (${ph})`).all(...cands.map((c) => c.id));
    const aDesDates = (c) => drows.some((x) => x.formation_id === c.id);
    // 1) correspondance EXACTE : formation_dates ou start_date, chaque interprétation M/D et D/M
    let exact = [];
    for (const d of dates) {
        for (const c of cands) {
            if (c.start_date === d || drows.some((x) => x.formation_id === c.id && x.date === d)) exact.push(c);
        }
    }
    exact = [...new Map(exact.map((c) => [c.event_id, c])).values()];
    if (exact.length) {
        exact.sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
        return String(exact[0].event_id);
    }
    // 2) v1.6.22 : correspondance MOIS/JOUR sur start_date des formations SANS formation_dates
    //    — rattrape les extraits sans année (« Le lundi 5 janvier » → start_date 2026 au lieu de
    //    2027 quand la clé MEC n'est pas posée). Uniquement si UN SEUL candidat matche.
    const sansDates = cands.filter((c) => !aDesDates(c) && c.start_date);
    let mj = [];
    for (const d of dates) {
        const [, m, jj] = d.split('-');
        for (const c of sansDates) {
            const [, sm, sj] = String(c.start_date).split('-');
            if (sm === m && sj === jj) mj.push(c);
        }
    }
    mj = [...new Map(mj.map((c) => [c.event_id, c])).values()];
    if (mj.length === 1) return String(mj[0].event_id);
    // 3) repli par plage [start_date, +370 j] UNIQUEMENT sur les formations SANS formation_dates,
    //    et UNIQUEMENT si UN SEUL candidat matche (plage ambiguë → non résolu)
    let plage = [];
    for (const d of dates) {
        const dd = new Date(d + 'T00:00:00Z');
        if (isNaN(dd)) continue;
        for (const c of sansDates) {
            const deb = new Date(c.start_date + 'T00:00:00Z');
            const fin = new Date(deb); fin.setUTCDate(fin.getUTCDate() + 370);
            if (dd >= deb && dd <= fin) plage.push(c);
        }
    }
    plage = [...new Map(plage.map((c) => [c.event_id, c])).values()];
    if (plage.length === 1) return String(plage[0].event_id);
    // 4) date fournie mais aucune formation du titre ne la contient → non résolu
    return null;
}

// ---- Import complet : parse → résolution event_id → upsert (idempotent) → auto-liens certains → miroir ----
// { appliquer: false } = dry-run (rapport seul, aucune écriture).
export function importerBookingsCsv(db, texte, { appliquer = false, notifier = () => {} } = {}) {
    const lignes = parserExportMecBookings(texte);
    // v1.6.23 : diagnostic — titres des formations en base + celles qui ont des vraies dates
    const titresConnus = new Set(db.prepare('SELECT title FROM formations').all().map((f) => normaliserTitre(f.title)));
    const formationsEnBase = db.prepare('SELECT COUNT(*) n FROM formations').get().n;
    const formationsAvecDates = db.prepare('SELECT COUNT(DISTINCT formation_id) n FROM formation_dates').get().n;
    const vus = new Set();
    const bookings = [];
    const avertissements = [];
    let doublonsFichier = 0;
    for (const l of lignes) {
        if (vus.has(l.id)) { doublonsFichier++; continue; } // dédoublonnage intra-fichier : 1re occurrence gagne
        vus.add(l.id);
        const event_id = l.event_id_direct || resoudreEventId(db, l); // v1.6.16 : colonne Event ID du CSV prioritaire
        if (l.member_no_brut) avertissements.push({ id: l.id, champ: 'member_no', valeur: l.member_no_brut, raison: 'format non reconnu (garde v1.6.8) — matching email/nom' });
        // v1.6.18 : details = JSON persisté en bookings_remote.details (titre/date + champs perso)
        const regVide = Object.values(l.reg || {}).every((v) => !v);
        const details = JSON.stringify({
            evenement: l.event_title, date_occ: l.date_occ, dates_occ: l.dates_occ,
            ...(regVide ? {} : { reg: Object.fromEntries(Object.entries(l.reg).filter(([, v]) => v)) })
        });
        bookings.push({
            id: l.id, event_id: event_id || '', _resolu: Boolean(event_id), event_title: l.event_title, date_occ: l.date_occ, _dateBrute: l.date_brute || '',
            member_no: l.member_no, first_name: l.first_name, last_name: l.last_name,
            email: l.email, booked_at: l.booked_at, status: l.status, details, passee: !!l.passee
        });
    }
    // (nonResolus calculés plus bas, après conservation des event_id existants)
    // v1.6.18 : snapshot des résa DÉJÀ en base (doublons de ce ré-import) AVANT upsert
    const anciens = new Map();
    const req = db.prepare('SELECT id, event_id, local_member_id, processed_action FROM bookings_remote WHERE id = ?');
    for (const b of bookings) {
        const old = req.get(String(b.id));
        if (old) {
            anciens.set(String(b.id), old);
            if (!b.event_id && old.event_id) {
                // v1.6.22 : date FUTURE non résolue → on garde l'event_id (protection : si les dates
                // des formations sont imprécises — extrait sans année, pas de clé MEC — un vidage
                // viderait tout : « plus personne d'inscrit »). Date PASSÉE non résolue → event_id
                // vidé : l'ancienne attribution était forcément fausse (event hors fenêtre).
                b.event_id = (b._dateBrute && b.passee) ? '' : old.event_id;
            }
        }
    }
    const existants = new Set(anciens.keys());
    // v1.6.22 : non résolu = event_id final vide (jamais de vidage : un doublon garde son event_id)
    const nonResolus = bookings.filter((b) => !b.event_id).map((b) => ({ id: b.id, evenement: b.event_title, date: b.date_occ, passee: !!b.passee, titreConnu: titresConnus.has(normaliserTitre(b.event_title)) }));
    const rapport = {
        lus: lignes.length, lignesUtiles: bookings.length, doublonsFichier,
        separateur: lignes.separateur, colonnes: Array.isArray(lignes.header) ? lignes.header.length : 0,
        ajoutes: bookings.length - existants.size, maj: existants.size,
        nonResolus, avertissements, applique: appliquer,
        formationsEnBase, formationsAvecDates // v1.6.23 : diagnostic (0 formation = sync pas faite / clé MEC absente)
    };
    if (!appliquer) return rapport;
    const { ajoutes, misAJour } = appliquerUpsert(db, bookings.map(({ _resolu, event_title, date_occ, _dateBrute, passee, ...b }) => b));
    // v1.6.18 : doublons (résa déjà en base) → on met AUSSI à jour le membre et l'inscription :
    let champsRemplis = 0, champsMaj = 0, inscriptionsDeplacees = 0, inscriptionsReparees = 0, reprisIgnores = 0, versNonResolus = 0;
    for (const b of bookings) {
        const old = anciens.get(String(b.id));
        if (!old) continue;
        // v1.6.22 : non résolu + date PASSÉE au ré-import → l'ancienne inscription est
        // forcément sur la mauvaise formation (event hors fenêtre) → on la DÉTACHE
        if (old.local_member_id && old.event_id && !String(b.event_id || '')) {
            const oldF = db.prepare('SELECT id, title FROM formations WHERE event_id = ?').get(old.event_id);
            if (oldF) {
                db.prepare('DELETE FROM formations_members WHERE formation_id = ? AND member_id = ?').run(oldF.id, old.local_member_id);
                versNonResolus++;
                notifier('non_resolu', `\u26a0\ufe0f R\u00e9sa ${b.id} (${b.event_title}, ${b.date_occ}) : date pass\u00e9e hors fen\u00eatre \u2192 inscription retir\u00e9e de \u00ab ${oldF.title} \u00bb.`, 'warning', { booking: b.id, member: old.local_member_id });
            }
        }
        if (old.local_member_id) {
            // l'event_id résolu a changé (meilleure résolution par date) → on DÉPLACE l'inscription
            if (old.event_id && String(b.event_id || '') && old.event_id !== String(b.event_id)) {
                const oldF = db.prepare('SELECT id, title FROM formations WHERE event_id = ?').get(old.event_id);
                const newF = db.prepare('SELECT id, title FROM formations WHERE event_id = ?').get(String(b.event_id));
                if (oldF && newF) {
                    db.prepare('DELETE FROM formations_members WHERE formation_id = ? AND member_id = ?').run(oldF.id, old.local_member_id);
                    inscrireDuBooking(db, b, old.local_member_id);
                    inscriptionsDeplacees++;
                    notifier('inscription_maj', `↔️ Inscription déplacée de « ${oldF.title} » vers « ${newF.title} » (re-résolution par date au ré-import).`, 'info', { booking: b.id, member: old.local_member_id });
                }
            }
            // v1.6.19 : inscription supprimée localement (bouton ✖ de formation.html) mais résa
            // toujours active côté site → le ré-import la RESTAURE (le CSV est la source de vérité)
            if (String(b.event_id || '')) {
                const fNow = db.prepare('SELECT id, title FROM formations WHERE event_id = ?').get(String(b.event_id));
                const deja = fNow && db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get(fNow.id, old.local_member_id);
                if (fNow && !deja) {
                    inscrireDuBooking(db, b, old.local_member_id);
                    inscriptionsReparees++;
                    const mb = db.prepare('SELECT first_name, last_name, member_no FROM members WHERE id = ?').get(old.local_member_id);
                    notifier('inscription_reparee', `✅ Inscription restaurée : ${mb ? mb.first_name + ' ' + mb.last_name + (mb.member_no ? ' #' + mb.member_no : '') : old.local_member_id} à « ${fNow.title} » (résa ${b.id} toujours active sur le site, ré-import).`, 'success', { booking: b.id, member: old.local_member_id, formation: fNow.id });
                }
            }
            // infos du membre rattaché : champs vides remplis, champs remplis MIS À JOUR (fiche site plus récente)
            const r = remplirChampsVidesMembre(db, old.local_member_id, b.details, { ecraser: true });
            champsRemplis += r.remplis; champsMaj += r.maj;
        }
        // résa « ignorée » (formation inconnue) que ce ré-import résout enfin → remise dans la file
        if (old.processed_action === 'ignored' && b.event_id && old.event_id !== String(b.event_id)) {
            db.prepare('UPDATE bookings_remote SET processed = 0 WHERE id = ?').run(b.id);
            reprisIgnores++;
        }
    }
    // v1.6.21 : non résolu + date PASSÉE = vieille résa d'un event hors fenêtre Gimaweb → on
    // l'auto-ignore (info, pas un warning) pour ne pas encombrer la file de revue ; une date
    // FUTURE sans formation reste dans la file (vraie anomalie à revue)
    let ignoresPassees = 0;
    for (const b of bookings) {
        if (!b._resolu && b.passee) {
            const r = db.prepare("UPDATE bookings_remote SET processed = 1, processed_action = 'ignored_passe', processed_at = ? WHERE id = ? AND processed = 0").run(new Date().toISOString(), String(b.id));
            if (r.changes) { ignoresPassees++; notifier('non_resolu_passe', `\u2139\ufe0f R\u00e9sa ${b.id} (${b.event_title}, ${b.date_occ}) : date pass\u00e9e, event hors fen\u00eatre \u2192 ignor\u00e9e automatiquement.`, 'info', { booking: b.id }); }
        }
    }
    const auto = autoTraiterCertains(db, notifier, [...vus], { idsEcraser: existants });
    const retraits = appliquerMiroir(db, notifier);
    rapport.ajoutes = ajoutes;
    rapport.maj = misAJour;
    rapport.autoLies = auto.filter((r) => r.action === 'auto_linked').length;
    rapport.champsMembresRemplis = champsRemplis + auto.reduce((n, r) => n + (r.champsRemplis || 0), 0);
    rapport.champsMembresMaj = champsMaj + auto.reduce((n, r) => n + (r.champsMisAJour || 0), 0);
    rapport.inscriptionsDeplacees = inscriptionsDeplacees;
    rapport.inscriptionsReparees = inscriptionsReparees;
    rapport.nonResolusPassees = nonResolus.filter((n) => n.passee).length;
    rapport.ignoresPassees = ignoresPassees;
    rapport.reprisIgnores = reprisIgnores;
    rapport.versNonResolus = versNonResolus;
    rapport.desinscriptions = retraits.length;
    return rapport;
}
