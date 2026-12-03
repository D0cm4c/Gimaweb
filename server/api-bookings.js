// Gimaweb — API M3b : réservations du site (bookings_remote) + matching + miroir
// Miroir gravé : « le site vend, l'app gère » — une réservation annulée côté site
// retire automatiquement l'inscription locale (toujours notifiée, jamais silencieuse).
// Matching hiérarchique : n° de membre > email exact (LOWER) > nom+prénom (candidats — jamais auto).
import express from 'express';
import crypto from 'crypto';
import { chiffrerSecret, dechiffrerSecret } from './secrets.js';

const nouvelId = (p) => `${p}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

const normaliserNom = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

export const creerApiBookings = (db, { notifier = () => {}, prochainNumero = () => null, sessionValide = () => false } = {}) => {
    const api = express.Router();

    // ---- Secret du plugin WP (push entrant Bearer + pull X-ADW-Secret) ----
    // v1.6.6 : posé dans la page Paramètres (table settings, CHIFFRÉ secrets.js, masqué),
    // .env (BOOKINGS_SECRET / ADW_PULL_SECRET) prioritaire si rempli. Pas de LAN : le site
    // est hébergé ailleurs, donc la synchro de prod passe par le PULL (sync-pull) ; le push
    // entrant ne sert que si plugin et serveur sont sur le même réseau.
    const getSetting = (k) => {
        const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
        return r ? String(r.value || '') : '';
    };
    const secretPluginSettings = () => {
        let v = getSetting('adw_plugin_secret').trim();
        if (v && !v.startsWith('v1:')) { // migration transparente valeur en clair
            v = chiffrerSecret(v);
            db.prepare("INSERT INTO settings (key, value) VALUES ('adw_plugin_secret', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(v);
        }
        return dechiffrerSecret(v);
    };
    const bookingsSecret = () => (process.env.BOOKINGS_SECRET || '').trim() || secretPluginSettings();
    const pullSecret = () => (process.env.ADW_PULL_SECRET || '').trim() || secretPluginSettings();
    // audit nov. 2026 (v1.5.23) : comparaison en temps constant (sha256 des deux côtés) — plus de === sur le secret
    const secretOk = (req) => {
        const secret = bookingsSecret();
        if (!secret) return false;
        const auth = req.headers.authorization || '';
        const fourni = auth.startsWith('Bearer ') ? auth.slice(7) : (req.get('x-adw-secret') || '');
        const hFourni = crypto.createHash('sha256').update(String(fourni), 'utf8').digest();
        const hAttendu = crypto.createHash('sha256').update(secret, 'utf8').digest();
        return crypto.timingSafeEqual(hFourni, hAttendu);
    };

    // ---- Matching hiérarchique (maquette matchBookingToMember) ----
    const matcherMembre = (booking) => {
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
    const inscrireDuBooking = (b, memberId) => {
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
    // Les bookings traités et annulés : reset + suppression de l'inscription locale.
    // Les non-traités annulés : ignorés (file de validation non polluée) — décision maquette.
    const appliquerMiroir = () => {
        // audit nov. 2026 (v1.5.22) : le miroir des annulations est ATOMIQUE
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

    // Upsert atomique d'une liste de réservations (push plugin ET pull de secours partagent ça)
    const appliquerUpsert = (bookings) => {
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

    // ---- Secret du plugin, posé depuis la page Paramètres (chiffré, jamais renvoyé en clair) ----
    api.get('/parametres/secret-plugin', (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const s = secretPluginSettings();
        res.json({
            presente: Boolean(s),
            masquee: s ? s.slice(0, 4) + '…' + s.slice(-4) : '',
            source: ((process.env.BOOKINGS_SECRET || '') || (process.env.ADW_PULL_SECRET || '')) ? 'env' : (s ? 'settings' : null)
        });
    });
    api.put('/parametres/secret-plugin', (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const secret = String(req.body?.secret ?? '').trim();
        if (secret === '') {
            db.prepare("DELETE FROM settings WHERE key = 'adw_plugin_secret'").run();
            notifier('info', '🔐 Secret du plugin ADW MEC API effacé — push entrant désactivé, pull à reconfigurer.', 'warning');
            return res.json({ presente: false, masquee: '' });
        }
        if (secret.length < 8) return res.status(400).json({ erreur: 'Ce secret semble trop court.' });
        db.prepare("INSERT INTO settings (key, value) VALUES ('adw_plugin_secret', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(chiffrerSecret(secret));
        notifier('info', '🔐 Secret du plugin ADW MEC API enregistré (chiffré) — push Bearer (même réseau) + pull X-ADW-Secret (sync-pull).', 'success');
        res.json({ presente: true, masquee: secret.slice(0, 4) + '…' + secret.slice(-4), source: 'settings' });
    });

    // ---- Réception (plugin WP, server-to-server, secret) ----
    api.post('/bookings/upsert', (req, res) => {
        if (!bookingsSecret()) {
            return res.status(503).json({ erreur: 'Secret du plugin non configuré — carte « Secret du plugin ADW MEC API » (Paramètres) ou BOOKINGS_SECRET dans le .env.' });
        }
        if (!secretOk(req)) return res.status(401).json({ erreur: 'Secret invalide.' });
        const bookings = req.body;
        if (!Array.isArray(bookings) || !bookings.length) {
            return res.status(400).json({ erreur: 'bookings : [{ id, event_id, first_name, last_name, email, booked_at, status, member_no? }] requis.' });
        }
        const { ajoutes, misAJour } = appliquerUpsert(bookings);
        const retraits = appliquerMiroir();
        notifier('info', `📥 ${ajoutes} réservation(s) récupérée(s) du site (${misAJour} mise(s) à jour).`, 'info', { ajoutes, misAJour });
        res.json({ ajoutes, misAJour, desinscriptions: retraits.length, retraits });
    });

    // Normalisation d'une réservation TIRÉE du site (plugin ADW MEC API) :
    // le plugin répond une enveloppe { version, count, items: [...] } avec des items
    // { id, event_id, event_title, date, created, modified, name, email, count, status, member_no, fields }
    // où status = post_status WP (publish/pending/trash). On aplati au format interne
    // { id, event_id, member_no, first_name, last_name, email, booked_at, status }.
    // Le format push ({ first_name, last_name, booked_at, status: CONFIRMED|CANCELED }) passe tel quel.
    const normaliserBookingPull = (b) => {
        let firstName = String(b.first_name || '');
        let lastName = String(b.last_name || '');
        if (!firstName && !lastName && b.name) {
            const parts = String(b.name).trim().split(/\s+/);
            firstName = parts.shift() || '';
            lastName = parts.join(' ');
        }
        const brut = String(b.status || '').toLowerCase();
        const mapStatut = { publish: 'CONFIRMED', pending: 'PENDING', trash: 'CANCELED', private: 'CONFIRMED', draft: 'DRAFT' };
        const status = mapStatut[brut] || String(b.status || '').toUpperCase() || 'CONFIRMED';
        return {
            id: b.id,
            event_id: b.event_id,
            member_no: b.member_no ?? null,
            first_name: firstName,
            last_name: lastName,
            email: String(b.email || ''),
            booked_at: String(b.booked_at || b.date || ''),
            status,
        };
    };

    // ---- Pull de secours (issue #75) : le serveur TIRE les inscriptions depuis le plugin WP ----
    // GET {origine WP}/wp-json/adw-mec/v1/inscriptions?since=<dernier synced_at>&per_page=100&page=N
    // header X-ADW-Secret = ADW_PULL_SECRET (.env, même valeur que côté WP). Garde session admin.
    api.post('/bookings/sync-pull', async (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const secretPull = pullSecret();
        const wpBase = process.env.WP_BASE || '';
        if (!secretPull || !wpBase) return res.status(503).json({ erreur: 'Secret du plugin / WP_BASE non configurés — carte « Secret du plugin ADW MEC API » (Paramètres) ou ADW_PULL_SECRET / WP_BASE dans le .env.' });
        try {
            const origine = new URL(wpBase).origin;
            const depuis = db.prepare('SELECT MAX(synced_at) AS m FROM bookings_remote').get();
            const since = (depuis && depuis.m) ? depuis.m : '1970-01-01 00:00:00';
            const recus = [];
            const vus = new Set();
            for (let page = 1; page <= 20; page++) {
                const url = `${origine}/wp-json/adw-mec/v1/inscriptions?since=${encodeURIComponent(since)}&per_page=100&page=${page}`;
                const r = await fetch(url, { headers: { Accept: 'application/json', 'X-ADW-Secret': secretPull }, signal: AbortSignal.timeout(15000) });
                if (!r.ok) return res.status(502).json({ erreur: `Pull WP impossible (HTTP ${r.status}).` });
                const data = await r.json();
                // enveloppe plugin { version, count, items } (contrat réel) ou tableau brut (rétro-compat)
                const items = Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
                // v1.6.8 : dédoublonnage par id DANS la page aussi (1re occurrence gagne) —
                // sinon un doublon dans la réponse écrasait le statut (ex. trash écrasé par publish)
                const nouveaux = [];
                for (const raw of items) {
                    const b = normaliserBookingPull(raw);
                    if (b.id == null) continue;
                    const k = String(b.id);
                    if (vus.has(k)) continue;
                    vus.add(k);
                    nouveaux.push(b);
                }
                recus.push(...nouveaux);
                if (items.length < 100 || !nouveaux.length) break;
            }
            const { ajoutes, misAJour } = appliquerUpsert(recus);
            const retraits = appliquerMiroir();
            notifier('info', `🔄 Réconciliation pull : ${recus.length} réservation(s) lue(s) sur le site depuis ${since.slice(0, 10)} (${ajoutes} ajoutée(s), ${misAJour} maj).`, 'info', { recus: recus.length, ajoutes, misAJour });
            res.json({ recus: recus.length, ajoutes, misAJour, desinscriptions: retraits.length, depuis: since });
        } catch (e) {
            console.error('[gimaweb] sync-pull bookings :', e && e.message ? e.message : e);
            res.status(502).json({ erreur: 'Pull WP impossible (site injoignable ou secret refusé ?).' });
        }
    });

    // ---- File de validation (écran humain) : chaque item avec son match calculé ----
    api.get('/bookings/non-traites', (req, res) => {
        const queue = db.prepare('SELECT * FROM bookings_remote WHERE processed = 0 ORDER BY booked_at ASC').all();
        res.json(queue.map((b) => ({ ...b, match: matcherMembre(b) })));
    });

    // Traitement manuel : linked (membre choisi), created (nouveau membre), ignored
    api.put('/bookings/:id/traitement', (req, res) => {
        const b = db.prepare('SELECT * FROM bookings_remote WHERE id = ?').get(req.params.id);
        if (!b) return res.status(404).json({ erreur: 'Réservation introuvable.' });
        if (b.processed) return res.status(409).json({ erreur: 'Réservation déjà traitée.' });
        const action = req.body?.action;
        if (!['linked', 'created', 'ignored'].includes(action)) {
            return res.status(400).json({ erreur: 'action : linked | created | ignored.' });
        }
        if (action === 'linked') {
            const memberId = req.body.member_id;
            if (!memberId) return res.status(400).json({ erreur: 'member_id requis pour linked.' });
            const m = db.prepare('SELECT id, first_name, last_name FROM members WHERE id = ?').get(memberId);
            if (!m) return res.status(404).json({ erreur: 'Membre introuvable.' });
            // audit nov. 2026 (v1.5.22) : inscription + maj booking + notification = UNE transaction
            const f = db.transaction(() => {
                const form = inscrireDuBooking(b, memberId);
                if (!form) {
                    db.prepare('UPDATE bookings_remote SET processed = 1, processed_action = ?, processed_at = ?, local_member_id = ? WHERE id = ?')
                        .run('ignored', new Date().toISOString(), null, b.id);
                    notifier('awaiting_validation', `⚠️ Réservation de ${b.first_name} ${b.last_name} ignorée : formation inconnue (n° ${b.event_id}).`, 'warning');
                    return null;
                }
                db.prepare('UPDATE bookings_remote SET processed = 1, processed_action = ?, processed_at = ?, local_member_id = ? WHERE id = ?')
                    .run('linked', new Date().toISOString(), memberId, b.id);
                notifier('auto_link', `🔗 ${m.first_name} ${m.last_name} rattaché·e à « ${form.title} » (validation manuelle).`, 'success', { booking: b.id, member: memberId });
                return form;
            })();
            if (!f) return res.json({ action: 'ignored', raison: 'formation inconnue' });
            return res.json({ action: 'linked', member_id: memberId });
        }
        if (action === 'created') {
            // audit nov. 2026 (v1.5.22) : création du membre + inscription + maj booking + notif = UNE transaction
            const { id, numero } = db.transaction(() => {
                const num = prochainNumero();
                const mid = nouvelId('mb');
                db.prepare('INSERT INTO members (id, first_name, last_name, email, start_date, member_no) VALUES (?, ?, ?, ?, ?, ?)')
                    .run(mid, b.first_name || '', b.last_name || '', b.email || '', (b.booked_at || '').slice(0, 10), num);
                const form = inscrireDuBooking(b, mid);
                db.prepare('UPDATE bookings_remote SET processed = 1, processed_action = ?, processed_at = ?, local_member_id = ? WHERE id = ?')
                    .run('created', new Date().toISOString(), mid, b.id);
                if (form) {
                    notifier('member_created', `➕ Nouveau membre créé : ${b.first_name} ${b.last_name} (#${num}) et inscrit·e à « ${form.title} ».`, 'success', { booking: b.id, member: mid });
                }
                return { id: mid, numero: num };
            })();
            return res.json({ action: 'created', member_id: id, member_no: numero });
        }
        // ignored — silencieux (décision maquette)
        db.prepare('UPDATE bookings_remote SET processed = 1, processed_action = ?, processed_at = ? WHERE id = ?')
            .run('ignored', new Date().toISOString(), b.id);
        res.json({ action: 'ignored' });
    });

    // Auto-traitement des matches certains (n° membre / email exact) — l'équivalent serveur
    // de l'ouverture de l'écran de validation. Les incertains restent dans la file pour l'humain.
    api.post('/bookings/traitement-automatique', (req, res) => {
        const queue = db.prepare('SELECT * FROM bookings_remote WHERE processed = 0 ORDER BY booked_at ASC').all();
        const resultats = [];
        for (const b of queue) {
            const match = matcherMembre(b);
            if (!match.certain || !match.member) continue;
            // audit nov. 2026 (v1.5.22) : chaque auto-traitement est ATOMIQUE (inscription + maj + notif)
            const f = db.transaction(() => {
                const form = inscrireDuBooking(b, match.member.id);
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
        res.json({ traites: resultats.length, resultats });
    });

    return api;
};
