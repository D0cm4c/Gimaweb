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
import { normaliserTitre } from './api-formations.js';
import { appliquerUpsert, appliquerMiroir, autoTraiterCertains } from './bookings-core.js';

// ---- Parseur CSV zéro-dep (BOM, guillemets, CRLF) ----
export function parserCsv(texte) {
    const t = String(texte || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [], cur = '', inQ = false;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (inQ) {
            if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
            else cur += c;
        } else if (c === '"') inQ = true;
        else if (c === ',') { row.push(cur); cur = ''; }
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
    const m = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2})[:hH](\d{2})/);
    if (!m) return null;
    let [, mo, jo, an, h, mi] = m;
    let month = Number(mo), day = Number(jo);
    if (month > 12 && day <= 12) { const t = month; month = day; day = t; } // défensif D/M
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    let year = Number(an); if (year < 100) year += 2000;
    const p2 = (n) => String(n).padStart(2, '0');
    return { date: `${year}-${p2(month)}-${p2(day)}`, time: `${p2(Number(h))}:${mi}` };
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
export function parserExportMecBookings(texte) {
    const rows = parserCsv(texte);
    if (!rows.length) return [];
    const header = rows[0].map(normHeader);
    const col = (...noms) => header.findIndex((h) => noms.includes(h));
    const iID = col('id');
    const iEvent = col('evenement', 'event', 'événement');
    const iDebut = col('date et heure de debut');
    const iCommande = col('date de commande');
    const iNom = col('nom');
    const iEmail = header.findIndex((h) => h === 'email'); // 1re colonne « Email » = acheteur
    const iConf = col('confirmation');
    const iMembre = header.findIndex((h) => /membre/.test(h));
    const iType = col('type');
    if (iID < 0) throw new Error("colonne 'ID' introuvable — ce n'est pas un export MEC Bookings ?");
    const out = [];
    for (const r of rows.slice(1)) {
        const id = String(r[iID] || '').trim();
        if (!id) continue; // lignes vides de fin d'export
        const type = iType >= 0 ? String(r[iType] || '').trim().toLowerCase() : 'booking';
        if (type && type !== 'booking') continue; // autres types de lignes MEC
        const nom = String(r[iNom] || '').trim();
        const parts = nom.split(/\s+/);
        const debut = parseDateUs(r[iDebut]);
        const commande = parseDateUs(r[iCommande]);
        const brutMembre = iMembre >= 0 ? String(r[iMembre] || '').trim() : '';
        const mNo = brutMembre.match(GARDE_MEMBER_NO);
        out.push({
            id,
            event_title: iEvent >= 0 ? String(r[iEvent] || '').trim() : '',
            date_occ: debut ? debut.date : '',
            member_no: mNo ? Number(mNo[1]) : null,
            member_no_brut: brutMembre && !mNo ? brutMembre : '',
            first_name: parts.shift() || '',
            last_name: parts.join(' '),
            email: iEmail >= 0 ? String(r[iEmail] || '').trim() : '',
            booked_at: commande ? `${commande.date} ${commande.time}:00` : (debut ? `${debut.date} ${debut.time}:00` : ''),
            status: mapStatutCsv(iConf >= 0 ? r[iConf] : '')
        });
    }
    return out;
}

// ---- Résolution titre d'événement (+ date d'occurrence) → event_id MEC des formations syncées ----
export function resoudreEventId(db, { event_title, date_occ }) {
    const cible = normaliserTitre(event_title || '');
    if (!cible) return null;
    const cands = db.prepare('SELECT id, event_id, title, start_date FROM formations').all()
        .filter((f) => normaliserTitre(f.title) === cible);
    if (!cands.length) return null;
    if (cands.length === 1) return String(cands[0].event_id);
    // même titre sur plusieurs modules (répété dans l'année) : la date d'occurrence départage
    let pool = cands;
    if (date_occ) {
        const ph = cands.map(() => '?').join(', ');
        const dates = db.prepare(`SELECT formation_id, date FROM formation_dates WHERE formation_id IN (${ph})`).all(...cands.map((c) => c.id));
        const avecDate = cands.filter((c) => c.start_date === date_occ || dates.some((d) => d.formation_id === c.id && d.date === date_occ));
        if (avecDate.length) pool = avecDate;
    }
    pool = [...pool].sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
    return String(pool[0].event_id);
}

// ---- Import complet : parse → résolution event_id → upsert (idempotent) → auto-liens certains → miroir ----
// { appliquer: false } = dry-run (rapport seul, aucune écriture).
export function importerBookingsCsv(db, texte, { appliquer = false, notifier = () => {} } = {}) {
    const lignes = parserExportMecBookings(texte);
    const vus = new Set();
    const bookings = [];
    const avertissements = [];
    let doublonsFichier = 0;
    for (const l of lignes) {
        if (vus.has(l.id)) { doublonsFichier++; continue; } // dédoublonnage intra-fichier : 1re occurrence gagne
        vus.add(l.id);
        const event_id = resoudreEventId(db, l);
        if (l.member_no_brut) avertissements.push({ id: l.id, champ: 'member_no', valeur: l.member_no_brut, raison: 'format non reconnu (garde v1.6.8) — matching email/nom' });
        bookings.push({
            id: l.id, event_id: event_id || '', _resolu: Boolean(event_id), event_title: l.event_title, date_occ: l.date_occ,
            member_no: l.member_no, first_name: l.first_name, last_name: l.last_name,
            email: l.email, booked_at: l.booked_at, status: l.status
        });
    }
    const nonResolus = bookings.filter((b) => !b._resolu).map((b) => ({ id: b.id, evenement: b.event_title, date: b.date_occ }));
    const existants = new Set();
    const req = db.prepare('SELECT id FROM bookings_remote WHERE id = ?');
    for (const b of bookings) if (req.get(String(b.id))) existants.add(String(b.id));
    const rapport = {
        lus: lignes.length, lignesUtiles: bookings.length, doublonsFichier,
        ajoutes: bookings.length - existants.size, maj: existants.size,
        nonResolus, avertissements, applique: appliquer
    };
    if (!appliquer) return rapport;
    const { ajoutes, misAJour } = appliquerUpsert(db, bookings.map(({ _resolu, event_title, date_occ, ...b }) => b));
    const auto = autoTraiterCertains(db, notifier, [...vus]);
    const retraits = appliquerMiroir(db, notifier);
    rapport.ajoutes = ajoutes;
    rapport.maj = misAJour;
    rapport.autoLies = auto.filter((r) => r.action === 'auto_linked').length;
    rapport.desinscriptions = retraits.length;
    return rapport;
}
