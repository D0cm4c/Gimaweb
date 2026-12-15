// Gimaweb — noyau « réservations du site » partagé entre les routes API
// (api-bookings.js) et l'import manuel CSV (import-bookings.js, v1.6.14).
// Extrait de api-bookings.js SANS changement de comportement (les tests m3
// couvrent upsert / matching / miroir / auto-traitement via l'API).
import crypto from 'crypto';

export const nouvelId = (p) => `${p}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

export const normaliserNom = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// ---- Matching hiérarchique (maquette matchBookingToMember) ----
// n° de membre (garde de format v1.6.8) > email exact (LOWER) > nom+prénom (candidats — jamais auto).
// v1.6.18 : dates « 05/01/27 » ambiguës (M/D de l'export MEC « 1/20/27 » vs D/M Excel FR
// « 05/01/2027 ») → les deux interprétations quand les deux sont valides.
export function datesPossibles(v) {
    const brut = String(v || '').trim();
    // v1.6.24 : format ISO « 2027-01-20 09:30:00 » (vrai export MEC récent) → date telle quelle
    const iso = brut.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{1,2}[:hH]\d{2})?/);
    if (iso) {
        const [, y, mo, jo] = iso;
        return (Number(mo) >= 1 && Number(mo) <= 12 && Number(jo) >= 1 && Number(jo) <= 31) ? [`${y}-${mo}-${jo}`] : [];
    }
    // v1.6.20 : l'heure est OPTIONNELLE (le vrai export a des dates seules « 05/01/2027 » aussi)
    const m = brut.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2})[:hH](\d{2}))?/);
    if (!m) return [];
    const a = Number(m[1]), b = Number(m[2]);
    let year = Number(m[3]); if (year < 100) year += 2000;
    const p2 = (n) => String(n).padStart(2, '0');
    const mk = (mo, jo) => (mo >= 1 && mo <= 12 && jo >= 1 && jo <= 31) ? `${year}-${p2(mo)}-${p2(jo)}` : null;
    const md = mk(a, b), dm = mk(b, a);
    const out = [];
    if (md) out.push(md);
    if (dm && dm !== md) out.push(dm);
    return out;
}

// Âge en années révolues depuis une date ISO (ou FR « 29/08/1971 »)
export function ageDepuisNaissance(v) {
    let iso = /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : (datesPossibles(String(v || '').replace(/[hH:].*$/, '') + ' 0:00')[0] || '');
    if (!iso) return null;
    const d = new Date(iso + 'T00:00:00Z');
    if (isNaN(d)) return null;
    const now = new Date();
    let age = now.getUTCFullYear() - d.getUTCFullYear();
    const m = now.getUTCMonth() - d.getUTCMonth();
    if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age--;
    return age >= 0 && age < 130 ? age : null;
}

// « CPAS » → 'cpas', « Pensionné » → 'pensionne' (valeurs historiques de la base : minuscules sans accents)
export const normaliserStatutSocial = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// v1.6.18 : remplit les champs du membre depuis les champs perso du formulaire MEC
// (details.reg lus dans l'export CSV). Une valeur vide du CSV n'est JAMAIS posée.
//   - champ vide côté membre → rempli (remplis++)
//   - champ déjà rempli → laissé tel quel, SAUF si opts.ecraser (ré-import d'un doublon :
//     la fiche remplie sur le site est plus récente) → mis à jour quand la valeur CSV diffère (maj++)
// Renvoie { remplis, maj }.
export function remplirChampsVidesMembre(db, memberId, details, { ecraser = false } = {}) {
    let reg = null;
    try { reg = (typeof details === 'string' ? JSON.parse(details || 'null') : details)?.reg || null; } catch { reg = null; }
    if (!reg) return { remplis: 0, maj: 0 };
    const m = db.prepare('SELECT * FROM members WHERE id = ?').get(memberId);
    if (!m) return { remplis: 0, maj: 0 };
    const set = [];
    const vals = [];
    let remplis = 0, maj = 0;
    const vide = (x) => x === null || x === undefined || String(x).trim() === '';
    const pose = (champ, colonne, valeur) => {
        if (valeur === null || valeur === undefined || String(valeur).trim() === '') return;
        const v = typeof valeur === 'number' ? valeur : String(valeur).trim();
        if (vide(m[colonne])) { set.push(`${champ} = ?`); vals.push(v); remplis++; }
        else if (ecraser && String(m[colonne]) !== String(v)) { set.push(`${champ} = ?`); vals.push(v); maj++; }
    };
    if (reg.naissance) { const a = ageDepuisNaissance(reg.naissance); if (a !== null) pose('age', 'age', a); }
    pose('address', 'address', reg.adresse);
    pose('postal_code', 'postal_code', reg.cp);
    pose('phone', 'phone', reg.tel);
    if (reg.genre) { const g = String(reg.genre).trim(); pose('gender', 'gender', g.length > 1 ? g.charAt(0).toUpperCase() : g.toUpperCase()); }
    if (reg.statut) pose('social_status', 'social_status', normaliserStatutSocial(reg.statut));
    if (!set.length) return { remplis, maj };
    vals.push(memberId);
    db.prepare(`UPDATE members SET ${set.join(', ')} WHERE id = ?`).run(...vals);
    return { remplis, maj };
}

export const creerMatcherMembre = (db) => (booking) => {
    if (booking.member_no != null && booking.member_no !== '') {
        // issue #75 : « ADW-1234 » → 1234. v1.6.8 : on n'accepte QUE le format n° de membre
        // (≥ 3 chiffres, préfixe « ADW » optionnel) — JAMAIS de texte libre : une adresse
        // type « Rue de l'ourthe, 8 » aurait extrait « 8 » → faux match CERTAIN sur le membre #8.
        const mNo = String(booking.member_no).match(/^\s*(?:adw[\s-]*)?(\d{3,})\s*$/i);
        if (mNo) {
            const parNo = db.prepare('SELECT * FROM members WHERE member_no = ? LIMIT 2').all(Number(mNo[1]));
            if (parNo.length === 1) return { member: parNo[0], method: 'member_no', certain: true };
        }
    }
    if (booking.email) {
        const parEmail = db.prepare('SELECT * FROM members WHERE LOWER(email) = LOWER(?) LIMIT 2').all(booking.email);
        if (parEmail.length === 1) return { member: parEmail[0], method: 'email', certain: true };
        if (parEmail.length > 1) return { candidates: parEmail, method: 'email', certain: false };
    }
    const candidats = db.prepare('SELECT * FROM members WHERE LOWER(last_name) = ? AND LOWER(first_name) = ?')
        .all(normaliserNom(booking.last_name), normaliserNom(booking.first_name));
    if (candidats.length) return { candidates: candidats, method: 'name', certain: false };
    return { method: 'none', certain: false };
};

// Inscription locale du member à la formation du booking (event_id → formation)
export const inscrireDuBooking = (db, b, memberId) => {
    const f = db.prepare('SELECT id, title FROM formations WHERE event_id = ?').get(String(b.event_id || ''));
    if (!f) return null;
    const deja = db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get(f.id, memberId);
    if (deja) return f;
    db.prepare('INSERT INTO formations_members (id, formation_id, member_id) VALUES (?, ?, ?)').run(nouvelId('fm'), f.id, memberId);
    // L'inscription retire de la liste d'attente (event_id)
    db.prepare('DELETE FROM waitlist WHERE member_id = ? AND formation_event_id = ?').run(memberId, String(b.event_id || ''));
    return f;
};

// ---- Miroir : annulations côté site → désinscription locale (notifiée) ----
export const appliquerMiroir = (db, notifier) => {
    return db.transaction(() => {
        const retraits = [];
        const annulesTraites = db.prepare(
            "SELECT * FROM bookings_remote WHERE processed = 1 AND processed_action != 'ignored' AND UPPER(status) IN ('CANCELED', 'CANCELLED', 'TRASH', 'REJECTED')"
        ).all();
        const resetIds = [];
        for (const b of annulesTraites) {
            if (b.local_member_id) {
                const formation = db.prepare('SELECT id, title FROM formations WHERE event_id = ?').get(String(b.event_id || ''));
                const membre = db.prepare('SELECT id, first_name, last_name FROM members WHERE id = ?').get(b.local_member_id);
                if (formation && membre) {
                    db.prepare('DELETE FROM formations_members WHERE formation_id = ? AND member_id = ?').run(formation.id, membre.id);
                    retraits.push({ booking_id: b.id, membre: `${membre.first_name} ${membre.last_name}`, formation: formation.title });
                    notifier('auto_unlink',
                        `🔴 Désinscription automatique : ${membre.first_name} ${membre.last_name} — « ${formation.title} » (réservation annulée sur le site).`,
                        'warning', { booking: b.id, member: membre.id, formation: formation.id });
                }
            }
            db.prepare('UPDATE bookings_remote SET processed = 0, processed_action = NULL, processed_at = NULL, local_member_id = NULL WHERE id = ?').run(b.id);
            resetIds.push(b.id);
        }
        if (resetIds.length) {
            const placeholders = resetIds.map(() => '?').join(', ');
            db.prepare(
                `UPDATE bookings_remote SET processed = 1, processed_action = 'ignored', processed_at = datetime('now')
                 WHERE processed = 0 AND id NOT IN (${placeholders}) AND UPPER(status) IN ('CANCELED', 'CANCELLED', 'TRASH', 'REJECTED')`
            ).run(...resetIds);
        } else {
            db.prepare(
                "UPDATE bookings_remote SET processed = 1, processed_action = 'ignored', processed_at = datetime('now') WHERE processed = 0 AND UPPER(status) IN ('CANCELED', 'CANCELLED', 'TRASH', 'REJECTED')"
            ).run();
        }
        return retraits;
    })();
};

// Upsert atomique d'une liste de réservations (push plugin, pull ET import CSV partagent ça).
// Clé naturelle = id de réservation MEC → jamais de doublon ; un id déjà connu est MIS À JOUR
// (champs du site uniquement — processed/local_member_id ne sont jamais touchés).
export const appliquerUpsert = (db, bookings) => {
    const now = new Date().toISOString();
    let ajoutes = 0, misAJour = 0;
    db.transaction(() => {
        for (const b of bookings) {
            if (!b || b.id == null) continue;
            const existing = db.prepare('SELECT id FROM bookings_remote WHERE id = ?').get(String(b.id));
            if (existing) {
                db.prepare(
                    `UPDATE bookings_remote SET event_id = ?, member_no = ?, first_name = ?, last_name = ?, email = ?, booked_at = ?, status = ?, synced_at = ?, details = COALESCE(?, details)
                     WHERE id = ?`
                ).run(String(b.event_id || ''), b.member_no ?? null, b.first_name || '', b.last_name || '', b.email || '', b.booked_at || '', b.status || '', now, b.details ?? null, String(b.id));
                misAJour += 1;
            } else {
                db.prepare(
                    'INSERT INTO bookings_remote (id, event_id, member_no, first_name, last_name, email, booked_at, status, synced_at, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                ).run(String(b.id), String(b.event_id || ''), b.member_no ?? null, b.first_name || '', b.last_name || '', b.email || '', b.booked_at || '', b.status || '', now, b.details ?? null);
                ajoutes += 1;
            }
        }
    })();
    return { ajoutes, misAJour };
};

// Auto-traitement des matches certains (n° membre / email exact) — l'équivalent serveur
// de l'ouverture de l'écran de validation. idsFiltre = null → toute la file non traitée.
export const autoTraiterCertains = (db, notifier, idsFiltre = null, { idsEcraser = null } = {}) => {
    let sql = 'SELECT * FROM bookings_remote WHERE processed = 0';
    const params = [];
    if (idsFiltre && idsFiltre.length) {
        sql += ` AND id IN (${idsFiltre.map(() => '?').join(', ')})`;
        params.push(...idsFiltre.map(String));
    }
    sql += ' ORDER BY booked_at ASC';
    const queue = db.prepare(sql).all(...params);
    const matcherMembre = creerMatcherMembre(db);
    const resultats = [];
    for (const b of queue) {
        const match = matcherMembre(b);
        if (!match.certain || !match.member) continue;
        let remplis = 0, maj = 0;
        const f = db.transaction(() => {
            const form = inscrireDuBooking(db, b, match.member.id);
            if (!form) {
                db.prepare('UPDATE bookings_remote SET processed = 1, processed_action = ?, processed_at = ?, local_member_id = ? WHERE id = ?')
                    .run('ignored', new Date().toISOString(), null, b.id);
                notifier('awaiting_validation', `⚠️ Réservation de ${b.first_name} ${b.last_name} ignorée : formation inconnue (n° ${b.event_id}).`, 'warning');
                return null;
            }
            db.prepare('UPDATE bookings_remote SET processed = 1, processed_action = ?, processed_at = ?, local_member_id = ? WHERE id = ?')
                .run('auto_linked', new Date().toISOString(), match.member.id, b.id);
            const ecraser = !!(idsEcraser && idsEcraser.has(String(b.id)));
            const r = remplirChampsVidesMembre(db, match.member.id, b.details, { ecraser });
            remplis = r.remplis; maj = r.maj;
            notifier('auto_link',
                `✅ ${match.member.first_name} ${match.member.last_name} rattaché·e automatiquement à « ${form.title} » (match ${match.method === 'member_no' ? 'n° membre' : 'email'}).`,
                'success', { booking: b.id, member: match.member.id, method: match.method });
            return form;
        })();
        if (!f) {
            resultats.push({ booking: b.id, action: 'ignored', raison: 'formation inconnue' });
            continue;
        }
        resultats.push({ booking: b.id, action: 'auto_linked', member_id: match.member.id, method: match.method, champsRemplis: remplis, champsMisAJour: maj });
    }
    return resultats;
};
