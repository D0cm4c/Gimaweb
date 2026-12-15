// Gimaweb — API M3b : réservations du site (bookings_remote) + matching + miroir
// Miroir gravé : « le site vend, l'app gère » — une réservation annulée côté site
// retire automatiquement l'inscription locale (toujours notifiée, jamais silencieuse).
// Matching hiérarchique : n° de membre > email exact (LOWER) > nom+prénom (candidats — jamais auto).
import express from 'express';
import crypto from 'crypto';
import { chiffrerSecret, dechiffrerSecret } from './secrets.js';
// v1.6.14 : noyau bookings partagé avec l'import CSV manuel (bookings-core.js)
import { nouvelId, creerMatcherMembre, inscrireDuBooking, appliquerUpsert, appliquerMiroir, autoTraiterCertains , remplirChampsVidesMembre } from './bookings-core.js';
import { importerBookingsCsv } from './import-bookings.js';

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

    // ---- Matching hiérarchique (extrait dans bookings-core.js, partagé avec l'import CSV) ----
    const matcherMembre = creerMatcherMembre(db);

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
        const { ajoutes, misAJour } = appliquerUpsert(db, bookings);
        const retraits = appliquerMiroir(db, notifier);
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
            const { ajoutes, misAJour } = appliquerUpsert(db, recus);
            const retraits = appliquerMiroir(db, notifier);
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
                const form = inscrireDuBooking(db, b, memberId);
                if (!form) {
                    db.prepare('UPDATE bookings_remote SET processed = 1, processed_action = ?, processed_at = ?, local_member_id = ? WHERE id = ?')
                        .run('ignored', new Date().toISOString(), null, b.id);
                    notifier('awaiting_validation', `⚠️ Réservation de ${b.first_name} ${b.last_name} ignorée : formation inconnue (n° ${b.event_id}).`, 'warning');
                    return null;
                }
                db.prepare('UPDATE bookings_remote SET processed = 1, processed_action = ?, processed_at = ?, local_member_id = ? WHERE id = ?')
                    .run('linked', new Date().toISOString(), memberId, b.id);
                // v1.6.18 : champs perso du formulaire MEC (import CSV) → champs vides du membre
                const maj = remplirChampsVidesMembre(db, memberId, b.details);
                if (maj.remplis) notifier('member_updated', `📋 Fiche de ${m.first_name} ${m.last_name} complétée depuis le formulaire (${maj.remplis} champ${maj.remplis > 1 ? 's' : ''}).`, 'info', { booking: b.id, member: memberId });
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
                // v1.6.18 : champs perso du formulaire MEC (import CSV) → nouveau membre
                remplirChampsVidesMembre(db, mid, b.details);
                const form = inscrireDuBooking(db, b, mid);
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
        const resultats = autoTraiterCertains(db, notifier);
        res.json({ traites: resultats.length, resultats });
    });

    // ---- v1.6.14 : import manuel d'un export CSV MEC « Bookings » ----
    // Tant que le plugin WP n'est pas déployé, on récupère les réservations à la main :
    // export CSV depuis l'admin MEC (Bookings → Export), collé ici. IDEMPOTENT :
    // la clé naturelle est l'ID de réservation MEC (bookings_remote.id) — un ID déjà
    // connu est mis à jour, jamais dupliqué. ?essai=1 (ou body {essai:true}) = dry-run.
    const lireBodyCsv = (req, res, next) => {
        if (typeof req.body === 'string') return next();
        if ((req.headers['content-type'] || '').includes('text/')) {
            return express.text({ type: 'text/*', limit: '8mb' })(req, res, next);
        }
        next();
    };
    api.post('/bookings/import-csv', lireBodyCsv, (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const csv = typeof req.body === 'string' ? req.body : String(req.body?.csv || '');
        if (!csv.trim()) return res.status(400).json({ erreur: 'CSV vide — body JSON { csv } ou text/csv requis.' });
        const essai = req.query.essai === '1' || req.body?.essai === true;
        try {
            const rapport = importerBookingsCsv(db, csv, { appliquer: !essai, notifier });
            if (!essai) {
                notifier('info',
                    `📥 Import CSV réservations : ${rapport.lus} lue(s) — ${rapport.ajoutes} ajoutée(s), ${rapport.maj} maj (doublons ignorés), ${rapport.autoLies || 0} rattachement(s) auto, ${rapport.desinscriptions || 0} désinscription(s).`,
                    'success', { lus: rapport.lus, ajoutes: rapport.ajoutes, maj: rapport.maj });
            }
            res.json(rapport);
        } catch (e) {
            console.error('[gimaweb] import CSV bookings :', e && e.message ? e.message : e);
            res.status(400).json({ erreur: 'CSV illisible : ' + (e && e.message ? e.message : e) });
        }
    });

    return api;
};
