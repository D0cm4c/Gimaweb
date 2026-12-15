// Gimaweb — noyau « réservations du site » partagé entre les routes API
// (api-bookings.js) et l'import manuel CSV (import-bookings.js, v1.6.14).
// Extrait de api-bookings.js SANS changement de comportement (les tests m3
// couvrent upsert / matching / miroir / auto-traitement via l'API).
import crypto from 'crypto';

export const nouvelId = (p) => `${p}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

export const normaliserNom = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// ---- Matching hiérarchique (maquette matchBookingToMember) ----
// n° de membre (garde de format v1.6.8) > email exact (LOWER) > nom+prénom (candidats — jamais auto).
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
                    `UPDATE bookings_remote SET event_id = ?, member_no = ?, first_name = ?, last_name = ?, email = ?, booked_at = ?, status = ?, synced_at = ?
                     WHERE id = ?`
                ).run(String(b.event_id || ''), b.member_no ?? null, b.first_name || '', b.last_name || '', b.email || '', b.booked_at || '', b.status || '', now, String(b.id));
                misAJour += 1;
            } else {
                db.prepare(
                    'INSERT INTO bookings_remote (id, event_id, member_no, first_name, last_name, email, booked_at, status, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
                ).run(String(b.id), String(b.event_id || ''), b.member_no ?? null, b.first_name || '', b.last_name || '', b.email || '', b.booked_at || '', b.status || '', now);
                ajoutes += 1;
            }
        }
    })();
    return { ajoutes, misAJour };
};

// Auto-traitement des matches certains (n° membre / email exact) — l'équivalent serveur
// de l'ouverture de l'écran de validation. idsFiltre = null → toute la file non traitée.
export const autoTraiterCertains = (db, notifier, idsFiltre = null) => {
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
            notifier('auto_link',
                `✅ ${match.member.first_name} ${match.member.last_name} rattaché·e automatiquement à « ${form.title} » (match ${match.method === 'member_no' ? 'n° membre' : 'email'}).`,
                'success', { booking: b.id, member: match.member.id, method: match.method });
            return form;
        })();
        if (!f) {
            resultats.push({ booking: b.id, action: 'ignored', raison: 'formation inconnue' });
            continue;
        }
        resultats.push({ booking: b.id, action: 'auto_linked', member_id: match.member.id, method: match.method });
    }
    return resultats;
};
