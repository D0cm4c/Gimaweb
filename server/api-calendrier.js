// Gimaweb — API v1.6.0 : intégration calendrier Nextcloud (CalDAV, lecture seule, MULTI-calendriers).
// Config (table settings, carte Paramètres, masquée) : `nextcloud_calendars_home` = home CalDAV
// (…/remote.php/dav/calendars/<user>/, déduit de n'importe quelle URL CalDAV de calendrier) et
// `nextcloud_calendars_actifs` = JSON des noms de calendriers sélectionnés (absent = tous).
// Un PROPFIND Depth:1 sur le home découvre les calendriers ; la sync ne lit QUE les actifs.
// Miroir des événements dans calendar_events (uid iCal = clé naturelle, raw = VEVENT complet,
// hash = sync incrémentale) + file de revue humaine (pattern bookings_remote) : un événement
// marqué « location » crée une VRAIE location (locations.calendar_uid = lien retour) qui entre
// dans le planning des salles et la détection de conflits. Annulation/suppression côté Nextcloud
// = miroir : la location liée est supprimée et notifiée (jamais silencieux).
// Identifiants Basic = NEXTCLOUD_USER / NEXTCLOUD_PASS (.env, compte de la sauvegarde WebDAV).
import express from 'express';
import crypto from 'crypto';
import { chargerEvenementsCalendrier, creneauxProposes, decouvrirCalendriers, localDepuisIso, normaliserHomeCalendriers } from './nextcloud-cal.js';
import { chiffrerSecret, dechiffrerSecret } from './secrets.js';

const nouvelId = (p) => `${p}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLE_HOME = 'nextcloud_calendars_home';
const CLE_ACTIFS = 'nextcloud_calendars_actifs';
const CLE_USER = 'nextcloud_user';
const CLE_PASS = 'nextcloud_pass';

// Reconstruit un objet "événement" depuis une ligne calendar_events (pour les créneaux proposés)
const evDepuisLigne = (r) => ({
    dtstart: r.dtstart ? { iso: r.dtstart, allday: r.allday, local: localDepuisIso(r.dtstart) } : null,
    dtend: r.dtend ? { iso: r.dtend, local: localDepuisIso(r.dtend) } : null,
    allday: r.allday,
    rrule: r.rrule || '',
    exdates: []
});

export const creerApiCalendrier = (db, { sessionValide = () => false, notifier = () => {} } = {}) => {
    const api = express.Router();

    const getSetting = (k) => {
        const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
        return r ? String(r.value || '').trim() : '';
    };
    const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
    const delSetting = (k) => db.prepare('DELETE FROM settings WHERE key = ?').run(k);
    const masquer = (s) => (s ? (s.length > 12 ? s.slice(0, 8) + '…' + s.slice(-4) : '…') : '');
    const homeActive = () => getSetting(CLE_HOME);
    // null = tous les calendriers découverts sont actifs (défaut)
    const actifsSelectionnes = () => {
        const brut = getSetting(CLE_ACTIFS);
        if (!brut) return null;
        try {
            const v = JSON.parse(brut);
            return Array.isArray(v) ? v.map(String) : null;
        } catch { return null; }
    };
    // Identifiants CalDAV : .env (NEXTCLOUD_USER/NEXTCLOUD_PASS) prioritaire, sinon la carte
    // Paramètres (table settings — même stockage masqué que la clé MEC, jamais renvoyée en clair).
    const identifiants = () => {
        const envUser = (process.env.NEXTCLOUD_USER || '').trim();
        const envPass = process.env.NEXTCLOUD_PASS || '';
        let sPass = getSetting(CLE_PASS);
        // v1.6.2 : le pass est stocké CHIFFRÉ (secrets.js) — migration transparente d'une valeur
        // écrite en clair avant v1.6.2 : on la rechiffre à la première lecture
        if (sPass && !sPass.startsWith('v1:')) { sPass = chiffrerSecret(sPass); setSetting(CLE_PASS, sPass); }
        return {
            user: envUser || getSetting(CLE_USER),
            pass: envPass !== '' ? envPass : dechiffrerSecret(sPass)
        };
    };
    const identifiantsOk = () => Boolean(identifiants().user && identifiants().pass);
    const etatCreds = () => {
        const envUser = (process.env.NEXTCLOUD_USER || '').trim();
        const envPass = process.env.NEXTCLOUD_PASS || '';
        const sUser = getSetting(CLE_USER);
        const sPass = getSetting(CLE_PASS);
        const source = (envUser && envPass) ? 'env' : (sUser || sPass) ? 'settings' : null;
        return {
            source,
            user: envUser || sUser || '',
            userPresente: Boolean(envUser || sUser),
            passPresente: Boolean(envPass || sPass),
            passMasquee: (envPass || sPass) ? '••••••••' : ''
        };
    };

    const validerDates = (dates) => {
        if (!Array.isArray(dates) || !dates.length) return { erreur: 'Au moins une date est requise.' };
        if (dates.length > 400) return { erreur: 'Trop de dates (400 max).' };
        for (const d of dates) {
            if (!d || !RE_DATE.test(String(d.date)) || !['AM', 'PM'].includes(d.slot)) {
                return { erreur: 'Chaque date doit être { date: AAAA-MM-JJ, slot: AM|PM }.' };
            }
            if (d.room_id !== undefined && d.room_id !== null && !db.prepare('SELECT 1 FROM rooms WHERE id = ?').get(String(d.room_id))) {
                return { erreur: 'Salle inconnue pour l’occurrence du ' + d.date + '.' };
            }
        }
        return null;
    };

    // Supprime la location liée à un uid (miroir annulation Nextcloud) + notifie
    const supprimerLocationLiee = (locationId, uid, summary) => {
        const l = db.prepare('SELECT id, titre FROM locations WHERE id = ?').get(locationId);
        if (!l) return false;
        db.prepare('DELETE FROM location_dates WHERE location_id = ?').run(l.id);
        db.prepare('DELETE FROM locations WHERE id = ?').run(l.id);
        notifier('location_supprimee',
            `🗑️ Location « ${l.titre} » supprimée automatiquement — l'événement « ${summary || uid} » a été annulé/supprimé dans Nextcloud.`,
            'warning', { calendar_uid: uid, location_id: l.id });
        return true;
    };

    // ---- Config (carte Paramètres, garde admin, jamais renvoyée en clair) ----
    api.get('/calendrier/config', async (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const home = homeActive();
        const actifs = actifsSelectionnes();
        const d = db.prepare('SELECT MAX(synced_at) AS derniere FROM calendar_events').get();
        let calendriers = [];
        if (home && identifiantsOk()) {
            try {
                const { user, pass } = identifiants();
                const decouverts = await decouvrirCalendriers({ homeUrl: home, user, pass });
                calendriers = decouverts.map((c) => ({ nom: c.nom, urlMasquee: masquer(c.url), actif: actifs === null ? true : actifs.includes(c.nom) }));
            } catch (e) {
                console.error('[gimaweb] découverte calendriers impossible :', e && e.message ? e.message : e);
            }
        }
        res.json({ homePresente: Boolean(home), homeMasquee: masquer(home), actifs, calendriers, creds: etatCreds(), derniereSync: d ? d.derniere : null });
    });

    api.put('/calendrier/config', (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        if ('home_url' in (req.body || {})) {
            const brut = String(req.body.home_url ?? '').trim();
            if (brut === '') {
                delSetting(CLE_HOME);
            } else {
                const home = normaliserHomeCalendriers(brut);
                if (!home) return res.status(400).json({ erreur: 'URL invalide — colle l’URL CalDAV d’un calendrier (…/remote.php/dav/calendars/<user>/<cal>/) ou le home (…/remote.php/dav/calendars/<user>/).' });
                setSetting(CLE_HOME, home);
            }
        }
        if ('actifs' in (req.body || {})) {
            const a = req.body.actifs;
            if (a === null || a === undefined || a === '') {
                delSetting(CLE_ACTIFS); // retour au défaut : tous les calendriers découverts
            } else if (Array.isArray(a) && a.every((x) => typeof x === 'string') && a.length <= 100) {
                setSetting(CLE_ACTIFS, JSON.stringify(a.map((s) => s.slice(0, 100))));
            } else {
                return res.status(400).json({ erreur: 'actifs : liste de noms de calendriers (strings), ou null pour « tous ».' });
            }
        }
        // Identifiants saisis dans la carte Paramètres : champ vide = effacé, absent = conservé
        if ('user' in (req.body || {})) {
            const u = String(req.body.user ?? '').trim().slice(0, 100);
            if (u === '') delSetting(CLE_USER); else setSetting(CLE_USER, u);
        }
        if ('pass' in (req.body || {})) {
            const p = String(req.body.pass ?? '');
            if (p === '') delSetting(CLE_PASS);
            else if (p.length > 200) return res.status(400).json({ erreur: 'pass : 200 caractères max.' });
            else setSetting(CLE_PASS, chiffrerSecret(p));
        }
        notifier('info', `📅 Calendrier Nextcloud ${homeActive() ? 'configuré (' + masquer(homeActive()) + ')' : 'déconfiguré'} — identifiants ${etatCreds().source === 'env' ? 'via .env' : etatCreds().passPresente ? 'enregistrés (carte Paramètres)' : 'MANQUANTS'}.`, 'info');
        res.json({ homePresente: Boolean(homeActive()), homeMasquee: masquer(homeActive()), actifs: actifsSelectionnes(), creds: etatCreds() });
    });

    // ---- Découverte : liste les calendriers du compte (garde admin) ----
    api.post('/calendrier/decouvrir', async (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const home = homeActive();
        if (!home) return res.status(400).json({ erreur: 'Home CalDAV non configuré — carte « Calendrier Nextcloud » de la page Paramètres.' });
        if (!identifiantsOk()) return res.status(503).json({ erreur: 'Identifiants Nextcloud manquants — saisis-les dans la carte « Calendrier Nextcloud » (Paramètres) ou pose NEXTCLOUD_USER / NEXTCLOUD_PASS dans le .env.' });
        try {
            const { user, pass } = identifiants();
            const decouverts = await decouvrirCalendriers({ homeUrl: home, user, pass });
            const actifs = actifsSelectionnes();
            res.json({
                homeMasquee: masquer(home),
                calendriers: decouverts.map((c) => ({ nom: c.nom, urlMasquee: masquer(c.url), actif: actifs === null ? true : actifs.includes(c.nom) }))
            });
        } catch (e) {
            console.error('[gimaweb] découverte calendriers impossible :', e && e.stack ? e.stack : e);
            res.status(502).json({ erreur: 'Découverte impossible (Nextcloud injoignable ou identifiants refusés ?).' });
        }
    });

    // ---- Sync : découvre les calendriers actifs puis REPORT sur chacun (jamais le navigateur) ----
    api.post('/calendrier/sync', async (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        try {
            const home = homeActive();
            if (!home) return res.status(400).json({ erreur: 'Home CalDAV non configuré — carte « Calendrier Nextcloud » de la page Paramètres.' });
            if (!identifiantsOk()) return res.status(503).json({ erreur: 'Identifiants Nextcloud manquants — saisis-les dans la carte « Calendrier Nextcloud » (Paramètres) ou pose NEXTCLOUD_USER / NEXTCLOUD_PASS dans le .env.' });
            const { user, pass } = identifiants();
            const decouverts = await decouvrirCalendriers({ homeUrl: home, user, pass });
            const actifs = actifsSelectionnes();
            const selection = decouverts.filter((c) => actifs === null || actifs.includes(c.nom));
            if (!selection.length) return res.status(400).json({ erreur: 'Aucun calendrier actif — coche au moins un calendrier dans la carte Paramètres.' });
            // fetchs AVANT la transaction (async), écritures atomiques ENSUITE
            const parCal = [];
            for (const cal of selection) {
                const events = await chargerEvenementsCalendrier({ url: cal.url, calendar: cal.nom, user, pass });
                parCal.push({ nom: cal.nom, events });
            }
            // audit nov. 2026 (v1.5.22) : tous les upserts + miroirs + notifs = UNE transaction
            const resultat = db.transaction(() => {
                const now = new Date().toISOString();
                const totaux = { total: 0, ajoutes: 0, misAJour: 0, inchanges: 0, retires: 0, annules: 0 };
                const detail = [];
                const ins = db.prepare(
                    `INSERT INTO calendar_events (uid, calendar, summary, description, location, organizer, dtstart, dtend, allday, rrule, status, raw, hash, synced_at, processed)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
                );
                const maj = db.prepare(
                    `UPDATE calendar_events SET calendar = ?, summary = ?, description = ?, location = ?, organizer = ?, dtstart = ?, dtend = ?,
                        allday = ?, rrule = ?, status = ?, raw = ?, hash = ?, synced_at = ? WHERE uid = ?`
                );
                for (const { nom, events } of parCal) {
                    const vus = new Set();
                    const c = { nom, total: 0, ajoutes: 0, misAJour: 0, inchanges: 0, retires: 0, annules: 0 };
                    for (const ev of events) {
                        if (!ev.uid || !ev.dtstart) continue;
                        vus.add(ev.uid);
                        c.total++;
                        const ex = db.prepare('SELECT uid, hash, processed, location_id, summary FROM calendar_events WHERE uid = ?').get(ev.uid);
                        if (ex && ex.hash === ev.hash) {
                            c.inchanges++;
                        } else if (!ex) {
                            ins.run(ev.uid, nom, ev.summary || '', ev.description || '', ev.location || '', ev.organizer || '',
                                ev.dtstart.iso, ev.dtend ? ev.dtend.iso : null, ev.allday ? 1 : 0, ev.rrule || '',
                                ev.status || 'CONFIRMED', JSON.stringify({ vevent: ev.raw, props: { uid: ev.uid, summary: ev.summary, dtstart: ev.dtstart.iso, dtend: ev.dtend ? ev.dtend.iso : null, rrule: ev.rrule, status: ev.status } }), ev.hash, now);
                            c.ajoutes++;
                        } else {
                            maj.run(nom, ev.summary || '', ev.description || '', ev.location || '', ev.organizer || '',
                                ev.dtstart.iso, ev.dtend ? ev.dtend.iso : null, ev.allday ? 1 : 0, ev.rrule || '',
                                ev.status || 'CONFIRMED', JSON.stringify({ vevent: ev.raw }), ev.hash, now, ev.uid);
                            c.misAJour++;
                            // événement modifié après traitement → repasse en file de revue (le lien location est conservé)
                            if (ex.processed === 1) {
                                db.prepare('UPDATE calendar_events SET processed = 0, action = NULL, processed_at = NULL WHERE uid = ?').run(ev.uid);
                            }
                        }
                        // Annulation côté Nextcloud → miroir : la location liée part avec, notifiée
                        if (String(ev.status).toUpperCase() === 'CANCELLED') {
                            const ex2 = db.prepare('SELECT location_id, summary FROM calendar_events WHERE uid = ?').get(ev.uid);
                            if (ex2 && ex2.location_id && supprimerLocationLiee(ex2.location_id, ev.uid, ex2.summary)) c.annules++;
                            db.prepare("UPDATE calendar_events SET processed = 1, action = 'ignored', processed_at = ?, location_id = NULL WHERE uid = ?").run(now, ev.uid);
                        }
                    }
                    // Événements supprimés côté Nextcloud (ce calendrier) : miroir + retrait de la ligne
                    const tous = db.prepare('SELECT uid, location_id, summary FROM calendar_events WHERE calendar = ?').all(nom);
                    for (const r of tous) {
                        if (vus.has(r.uid)) continue;
                        if (r.location_id && supprimerLocationLiee(r.location_id, r.uid, r.summary)) c.annules++;
                        db.prepare('DELETE FROM calendar_events WHERE uid = ?').run(r.uid);
                        c.retires++;
                    }
                    detail.push(c);
                    for (const k of Object.keys(totaux)) totaux[k] += c[k] || 0;
                }
                notifier('info',
                    `📅 Sync Nextcloud : ${selection.length} calendrier(s) actif(s) — ${totaux.total} événement(s) : ${totaux.ajoutes} ajouté(s), ${totaux.misAJour} mis à jour, ${totaux.inchanges} inchangé(s), ${totaux.retires} retiré(s)${totaux.annules ? `, ${totaux.annules} annulation(s) appliquée(s)` : ''}.`,
                    'success', { home: masquer(home), calendriers: detail });
                return { ...totaux, calendriers: detail, decouverts: decouverts.length };
            })();
            res.json(resultat);
        } catch (e) {
            console.error('[gimaweb] sync calendrier Nextcloud impossible :', e && e.stack ? e.stack : e);
            res.status(502).json({ erreur: 'Sync impossible (Nextcloud injoignable ou identifiants refusés ?).' });
        }
    });

    // ---- File de revue + historique (filtre optionnel par calendrier) ----
    api.get('/calendrier/evenements', (req, res) => {
        // v1.6.2 (audit incident v1.6.0, F2) : le miroir calendrier exige une session admin, comme toutes les autres routes du module
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const filtre = String(req.query.filtre || 'non-traites');
        let sql = 'SELECT ce.*, l.titre AS location_titre FROM calendar_events ce LEFT JOIN locations l ON l.id = ce.location_id WHERE 1=1';
        const params = [];
        if (filtre === 'non-traites') { sql += ' AND ce.processed = 0 AND UPPER(ce.status) != ?'; params.push('CANCELLED'); }
        else if (filtre === 'traites') { sql += ' AND ce.processed = 1'; }
        if (req.query.calendrier) { sql += ' AND ce.calendar = ?'; params.push(String(req.query.calendrier)); }
        if (req.query.du) { sql += ' AND substr(ce.dtstart, 1, 10) >= ?'; params.push(String(req.query.du)); }
        if (req.query.au) { sql += ' AND substr(ce.dtstart, 1, 10) <= ?'; params.push(String(req.query.au)); }
        sql += ' ORDER BY ce.dtstart ASC, ce.uid ASC';
        const rows = db.prepare(sql).all(...params);
        res.json(rows.map((r) => ({ ...r, creneaux_proposes: creneauxProposes(evDepuisLigne(r)) })));
    });

    api.get('/calendrier/evenements/:uid', (req, res) => {
        // v1.6.2 (audit incident v1.6.0, F2) : idem — 401 sans session
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const r = db.prepare('SELECT ce.*, l.titre AS location_titre FROM calendar_events ce LEFT JOIN locations l ON l.id = ce.location_id WHERE ce.uid = ?').get(String(req.params.uid));
        if (!r) return res.status(404).json({ erreur: 'Événement introuvable.' });
        let raw = null;
        try { raw = r.raw ? JSON.parse(r.raw) : null; } catch { raw = null; }
        res.json({ ...r, raw, creneaux_proposes: creneauxProposes(evDepuisLigne(r)) });
    });

    // ---- Revue un par un : marquer « location » (crée la vraie location) ou « ignorer » ----
    api.put('/calendrier/evenements/:uid/traiter', (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const ev = db.prepare('SELECT * FROM calendar_events WHERE uid = ?').get(String(req.params.uid));
        if (!ev) return res.status(404).json({ erreur: 'Événement introuvable.' });
        if (ev.processed) return res.status(409).json({ erreur: 'Événement déjà traité.' });
        const action = req.body?.action;
        if (!['location', 'ignorer'].includes(action)) {
            return res.status(400).json({ erreur: 'action : location | ignorer.' });
        }
        if (action === 'ignorer') {
            db.prepare("UPDATE calendar_events SET processed = 1, action = 'ignored', processed_at = ? WHERE uid = ?")
                .run(new Date().toISOString(), ev.uid);
            return res.json({ action: 'ignored' });
        }
        // action = location : salle requise, dates = celles envoyées (pré-remplies) ou les créneaux proposés
        const room = req.body?.room_id ? db.prepare('SELECT * FROM rooms WHERE id = ?').get(String(req.body.room_id)) : null;
        if (!room) return res.status(400).json({ erreur: 'Salle inconnue — choisis une salle de l’Atelier.' });
        const dates = Array.isArray(req.body?.dates) ? req.body.dates : creneauxProposes(evDepuisLigne(ev));
        const probleme = validerDates(dates);
        if (probleme) return res.status(400).json(probleme);
        const titre = String(req.body?.titre ?? ev.summary ?? '').trim();
        if (!titre) return res.status(400).json({ erreur: 'Le titre (locataire/intitulé) est requis.' });
        const animateur = String(req.body?.animateur ?? '').trim() || null;
        const contact = String(req.body?.contact ?? ev.organizer ?? '').trim() || null;
        const notes = String(req.body?.notes ?? String(ev.description || '').slice(0, 500)).trim() || null;
        // audit nov. 2026 (v1.5.22) : location + créneaux + maj événement + notification = UNE transaction
        const locationId = db.transaction(() => {
            const now = new Date().toISOString();
            let lid = ev.location_id && db.prepare('SELECT id FROM locations WHERE id = ?').get(ev.location_id) ? ev.location_id : null;
            const existait = Boolean(lid);
            if (lid) {
                db.prepare('UPDATE locations SET titre = ?, room_id = ?, animateur = ?, contact = ?, notes = ? WHERE id = ?')
                    .run(titre, room.id, animateur, contact, notes, lid);
                db.prepare('DELETE FROM location_dates WHERE location_id = ?').run(lid);
            } else {
                lid = nouvelId('loc');
                db.prepare('INSERT INTO locations (id, titre, room_id, animateur, contact, notes, created_at, calendar_uid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
                    .run(lid, titre, room.id, animateur, contact, notes, now, ev.uid);
            }
            const ins = db.prepare('INSERT OR IGNORE INTO location_dates (id, location_id, date, slot, room_id, animateur) VALUES (?, ?, ?, ?, ?, ?)');
            for (const d of dates) ins.run(nouvelId('ld'), lid, d.date, d.slot, d.room_id ? String(d.room_id) : null, d.animateur ? String(d.animateur).trim() || null : null);
            db.prepare("UPDATE calendar_events SET processed = 1, action = 'location', location_id = ?, processed_at = ? WHERE uid = ?")
                .run(lid, now, ev.uid);
            notifier(existait ? 'location_modifiee' : 'location_creee',
                `🔑 Location « ${titre} » ${existait ? 'mise à jour' : 'créée'} depuis le calendrier Nextcloud « ${ev.calendar || ''} » (événement « ${ev.summary || ev.uid} », ${dates.length} créneau${dates.length > 1 ? 'x' : ''}).`,
                'success', { calendar_uid: ev.uid, location_id: lid });
            return lid;
        })();
        res.json({ action: 'location', location_id: locationId });
    });

    // ---- Aperçu des conflits AVANT de créer la location (mêmes requêtes que api-locations) ----
    api.post('/calendrier/conflits', (req, res) => {
        if (!sessionValide(req)) return res.status(401).json({ erreur: 'Session admin requise.' });
        const room = req.body?.room_id ? db.prepare('SELECT * FROM rooms WHERE id = ?').get(String(req.body.room_id)) : null;
        if (!room) return res.status(400).json({ erreur: 'Salle inconnue.' });
        const probleme = validerDates(req.body?.dates);
        if (probleme) return res.status(400).json(probleme);
        const conflits = [];
        for (const d of req.body.dates) {
            const rid = d.room_id ? String(d.room_id) : room.id;
            const autresLocs = db.prepare(
                `SELECT l2.titre, ld.date, ld.slot FROM location_dates ld JOIN locations l2 ON l2.id = ld.location_id
                 WHERE COALESCE(ld.room_id, l2.room_id) = ? AND ld.date = ? AND ld.slot = ?`
            ).all(rid, d.date, d.slot);
            for (const o of autresLocs) conflits.push({ type: 'location', ...o });
            const formations = db.prepare(
                `SELECT f.title, fd.date, fd.slot FROM formation_dates fd JOIN formations f ON f.id = fd.formation_id
                 WHERE f.room_id = ? AND fd.date = ? AND fd.slot = ?`
            ).all(rid, d.date, d.slot);
            for (const f of formations) conflits.push({ type: 'formation', titre: f.title, date: f.date, slot: f.slot });
        }
        res.json(conflits);
    });

    return api;
};
