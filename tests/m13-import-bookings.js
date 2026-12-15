// Test fonctionnel M13 (v1.6.14) : import manuel d'un export CSV MEC « Bookings ».
// - parseur CSV fidèle (BOM, guillemets, CRLF, lignes vides finales)
// - ID de réservation = clé naturelle → import IDEMPOTENT (jamais de doublon)
// - event_id résolu par titre normalisé + date d'occurrence (formation_dates)
// - garde member_no (v1.6.8) : « Rue de l'ourthe, 8 » JAMAIS retenu comme n°
// - auto-rattachement des matchs certains (n° membre / email), miroir des annulations
// - dry-run par défaut (appliquer: false = aucune écriture)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { importerBookingsCsv, parserCsv, parserExportMecBookings, resoudreEventId } from '../server/import-bookings.js';

const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'));
const Database = require('better-sqlite3');

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`  ✅ ${label}`); } else { console.log(`  ❌ ${label}`, extra !== undefined ? JSON.stringify(extra) : ''); } };

// DB en mémoire depuis le vrai schéma
const db = new Database(':memory:');
db.exec(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'schema.sql'), 'utf8'));
const notifs = [];
const notifier = (type, message) => notifs.push({ type, message });

// Membres : #1234 Jean Dupont (email connu), #777 Marie Martin
db.prepare("INSERT INTO members (id, first_name, last_name, email, member_no, start_date) VALUES ('m1', 'Jean', 'Dupont', 'jean.dupont@test.be', 1234, '2020-01-01')").run();
db.prepare("INSERT INTO members (id, first_name, last_name, email, member_no, start_date) VALUES ('m2', 'Marie', 'Martin', 'marie.martin@test.be', 777, '2021-01-01')").run();
// Formations syncées : 11285 « Transférer et classer vos photos ! » (20/01/2027),
// 11170 « Je débute en informatique » (05/01/2027) + un doublon de titre plus ancien 10782 (2026)
db.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f1', '11285', 'Transférer et classer vos photos !', '2027-01-20')").run();
db.prepare("INSERT INTO formation_dates (id, formation_id, date, slot) VALUES ('fd1', 'f1', '2027-01-20', 'AM')").run();
db.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f2', '11170', 'Je débute en informatique', '2027-01-05')").run();
db.prepare("INSERT INTO formation_dates (id, formation_id, date, slot) VALUES ('fd2', 'f2', '2027-01-05', 'AM')").run();
db.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f3', '10782', 'Je débute en informatique', '2026-10-05')").run();
db.prepare("INSERT INTO formation_dates (id, formation_id, date, slot) VALUES ('fd3', 'f3', '2026-10-05', 'AM')").run();

// ---- CSV à la structure EXACTE du vrai export (32 colonnes FR) ----
const HEADER = 'ID,Événement,Date et heure de début,Date et heure de fin,Lieu,Date de commande,Billets,Seats,ID de transaction,Prix total,Passerelle,Nom,Email,Variation de ticket,Confirmation,Vérification,Autres dates,Checkin Status,Checkin DateTime,Nom et Prénom,Email,Numéro de membre (Optionnel),Date de naissance,Adresse postale,Code postal,Téléphone,Genre,Statut,Paiement validé (Type),Réponse au SMS de rappel,Fichiers joints,Type';
const ligne = (o) => {
    const r = new Array(32).fill('');
    r[0] = o.id; r[1] = o.event; r[2] = o.debut || ''; r[3] = o.fin || ''; r[4] = o.lieu || "L'Atelier du web";
    r[5] = o.commande || ''; r[6] = o.billet || 'Ateliers (7€)'; r[7] = '1'; r[8] = 'TX1'; r[9] = '7.00€'; r[10] = 'Regler sur place';
    r[11] = o.nom || ''; r[12] = o.email || ''; r[14] = o.confirmation || 'Confirmé'; r[15] = 'Vérifié';
    r[21] = o.membre || ''; // colonne « Numéro de membre (Optionnel) » comme dans le vrai export
    r[31] = 'booking';
    // échappement CSV des champs contenant une virgule
    return r.map((v) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(',');
};
const CSV = [
    HEADER,
    ligne({ id: '90001', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/10/26 23:34', nom: 'Jean Dupont', email: 'JEAN.DUPONT@TEST.BE', membre: 'ADW-1234', confirmation: 'Confirmé' }),
    ligne({ id: '90002', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/11/26 8:02', nom: 'Marie Martin', email: 'marie.martin@test.be', membre: "Rue de l'ourthe, 8", confirmation: 'En attente' }), // colonne décalée comme sur le vrai export
    ligne({ id: '90003', event: 'Je débute en informatique', debut: '1/5/27 9:30', commande: '12/01/26 10:00', nom: 'Inconnu Personne', email: 'personne@nowhere.be', membre: '999', confirmation: 'Confirmé' }),
    ligne({ id: '90004', event: 'Atelier Mystère, niveau 2', debut: '2/2/27 9:30', commande: '12/02/26 9:00', nom: 'Nouveau Venu', email: 'venu@test.be', membre: '', confirmation: 'Confirmé' }), // titre avec virgule + événement inconnu
    ligne({ id: '90001', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/10/26 23:34', nom: 'Jean Dupont', email: 'jean.dupont@test.be', membre: 'ADW-1234', confirmation: 'Annulé' }), // doublon d'ID dans le fichier : la 1re gagne
    ligne({ id: '90005', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/12/26 11:11', nom: 'Anonyme Inconnu', email: 'x@y.zz', membre: '', confirmation: 'Annulé' }),
    ',,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,', // ligne vide de fin d'export
    ',,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,'
].join('\r\n');

try {
    // ---- 0. parseur ----
    verifie('parseur CSV : BOM + guillemets + CRLF', parserCsv('\uFEFFa,"b,c","d""e"\r\n1,2,3').length === 2 && parserCsv('\uFEFFa,"b,c"')[0][1] === 'b,c');
    const parsees = parserExportMecBookings(CSV);
    verifie('export MEC : 6 lignes lues, lignes vides ignorées', parsees.length === 6, parsees.length);
    verifie('date US « 1/20/27 9:29 » → 2027-01-20', parsees[0].date_occ === '2027-01-20', parsees[0].date_occ);
    verifie('booked_at « 12/10/26 23:34 » → 2026-12-10 23:34:00', parsees[0].booked_at === '2026-12-10 23:34:00', parsees[0].booked_at);
    verifie('statuts : Confirmé→CONFIRMED, En attente→PENDING, Annulé→CANCELED', parsees[0].status === 'CONFIRMED' && parsees[1].status === 'PENDING' && parsees[4].status === 'CANCELED', parsees.map((p) => p.status).join(','));
    verifie('garde member_no : « ADW-1234 » → 1234', parsees[0].member_no === 1234, parsees[0].member_no);
    verifie('garde member_no : « Rue de l\'ourthe, 8 » → null (jamais un n°)', parsees[1].member_no === null && parsees[1].member_no_brut.includes('ourthe'), parsees[1].member_no_brut);
    verifie('titre avec virgule bien déséchappé', parsees[3].event_title === 'Atelier Mystère, niveau 2', parsees[3].event_title);

    // ---- résolution event_id ----
    verifie('résolution : titre + date 2027-01-05 → 11170 (pas le doublon 2026)', resoudreEventId(db, { event_title: 'Je débute en informatique', date_occ: '2027-01-05' }) === '11170');
    verifie('résolution : titre seul → la formation la plus récente (11170)', resoudreEventId(db, { event_title: 'Je débute en informatique', date_occ: '' }) === '11170');
    verifie('résolution : titre inconnu → null', resoudreEventId(db, { event_title: 'Rien', date_occ: '' }) === null);

    // ---- 1. DRY-RUN : aucune écriture ----
    const sec = importerBookingsCsv(db, CSV, { appliquer: false, notifier });
    verifie('dry-run : applique=false, 6 lues, 1 doublon fichier, 5 utiles', sec.applique === false && sec.lus === 6 && sec.doublonsFichier === 1 && sec.lignesUtiles === 5, sec);
    verifie('dry-run : 5 ajoutes prévus, 0 maj', sec.ajoutes === 5 && sec.maj === 0, { a: sec.ajoutes, m: sec.maj });
    verifie('dry-run : AUCUNE écriture en base', db.prepare('SELECT COUNT(*) c FROM bookings_remote').get().c === 0);
    verifie('dry-run : 1 avertissement member_no (colonne décalée)', sec.avertissements.length === 1 && sec.avertissements[0].id === '90002', sec.avertissements);
    verifie('dry-run : 1 événement non résolu (Atelier Mystère)', sec.nonResolus.length === 1 && sec.nonResolus[0].id === '90004', sec.nonResolus);

    // ---- 2. APPLY ----
    const rap = importerBookingsCsv(db, CSV, { appliquer: true, notifier });
    verifie('apply : 5 réservations insérées', db.prepare('SELECT COUNT(*) c FROM bookings_remote').get().c === 5);
    verifie('apply : rapport ajoutes=5, maj=0, doublonsFichier=1', rap.ajoutes === 5 && rap.maj === 0 && rap.doublonsFichier === 1, rap);
    const b1 = db.prepare('SELECT * FROM bookings_remote WHERE id = ?').get('90001');
    verifie('90001 : event_id résolu 11285, member_no 1234, CONFIRMED, booked_at 2026-12-10 23:34:00', b1.event_id === '11285' && b1.member_no === 1234 && b1.status === 'CONFIRMED' && b1.booked_at === '2026-12-10 23:34:00', b1);
    verifie('90001 : doublon fichier ignoré — statut 1re occurrence (CONFIRMED, pas Annulé)', b1.status === 'CONFIRMED');
    verifie('90001 : auto-ratttaché à Jean Dupont (m1) par n° membre', b1.processed === 1 && b1.processed_action === 'auto_linked' && b1.local_member_id === 'm1', b1);
    verifie('90001 : inscrit à la formation f1 (formations_members)', !!db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f1', 'm1'));
    const b2 = db.prepare('SELECT * FROM bookings_remote WHERE id = ?').get('90002');
    verifie('90002 : membre « Rue de l\'ourthe, 8 » stocké NULL + PENDING + email conservé', b2.member_no === null && b2.status === 'PENDING' && b2.email === 'marie.martin@test.be', b2);
    verifie('90002 : auto-ratttaché à Marie Martin (m2) par EMAIL (casse-insensible)', b2.local_member_id === 'm2' && b2.processed_action === 'auto_linked', b2);
    const b3 = db.prepare('SELECT * FROM bookings_remote WHERE id = ?').get('90003');
    verifie('90003 : « Je débute en informatique » 1/5/27 → event 11170 (désambigué par la date)', b3.event_id === '11170', b3.event_id);
    verifie('90003 : membre 999 inconnu + email inconnu → reste dans la file (processed=0)', b3.processed === 0, b3.processed);
    const b4 = db.prepare('SELECT * FROM bookings_remote WHERE id = ?').get('90004');
    verifie('90004 : événement inconnu → event_id vide, signalé nonRésolu, pas de crash', b4.event_id === '' && rap.nonResolus.some((n) => n.id === '90004'), b4.event_id);
    const b5 = db.prepare('SELECT * FROM bookings_remote WHERE id = ?').get('90005');
    verifie('90005 : annulé non traité → ignoré par le miroir (processed=1, action=ignored)', b5.status === 'CANCELED' && b5.processed === 1 && b5.processed_action === 'ignored', b5);
    verifie('apply : 2 rattachements auto, 0 désinscription', rap.autoLies === 2 && rap.desinscriptions === 0, { al: rap.autoLies, d: rap.desinscriptions });

    // ---- 3. IDEMPOTENCE : ré-import du même fichier ----
    const rap2 = importerBookingsCsv(db, CSV, { appliquer: true, notifier });
    verifie('ré-import : 0 ajout, 5 maj, toujours 5 lignes en base (PAS de doublon)', rap2.ajoutes === 0 && rap2.maj === 5 && db.prepare('SELECT COUNT(*) c FROM bookings_remote').get().c === 5, rap2);
    verifie('ré-import : pas de double inscription (formations_members toujours 2)', db.prepare('SELECT COUNT(*) c FROM formations_members').get().c === 2);

    // ---- 4. MIROIR : 90002 passe « Annulé » dans un nouvel export ----
    const CSV2 = [HEADER, ligne({ id: '90002', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/11/26 8:02', nom: 'Marie Martin', email: 'marie.martin@test.be', membre: "Rue de l'ourthe, 8", confirmation: 'Annulé' })].join('\r\n');
    const rap3 = importerBookingsCsv(db, CSV2, { appliquer: true, notifier });
    verifie('miroir : 90002 annulé → désinscription de Marie de f1 (notifiée)', rap3.desinscriptions === 1 && !db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f1', 'm2'), rap3.desinscriptions);
    verifie('miroir : notification auto_unlink émise', notifs.some((n) => n.type === 'auto_unlink' && /Marie Martin/.test(n.message)));


    // ---- 5. v1.6.16 : robustesse du parseur sur les vrais exports Excel ----
    const { detecterSeparateur, lireCsvFichier } = await import('../server/import-bookings.js');
    verifie('détection séparateur : virgule', detecterSeparateur(CSV) === ',');
    const CSV_PT = CSV.split('\r\n').join('\r\n').replace(/,/g, (m, off, str) => {
        // remplace les virgules HORS guillemets par des points-virgules
        let inQ = false;
        for (let i = 0; i < off; i++) { if (str[i] === '"') inQ = !inQ; }
        return inQ ? ',' : ';';
    });
    verifie('détection séparateur : point-virgule (export Excel FR)', detecterSeparateur(CSV_PT) === ';');
    const pPt = parserExportMecBookings(CSV_PT);
    verifie('CSV « ; » : 6 lignes, mêmes valeurs (séparateur auto)', pPt.length === 6 && pPt[0].id === '90001' && pPt[0].member_no === 1234 && pPt.separateur === ';', { n: pPt.length, sep: pPt.separateur });

    // ligne de titre avant l'en-tête
    const CSV_TITRE = 'Export des réservations — atelierduweb.be\r\n' + CSV;
    const pTitre = parserExportMecBookings(CSV_TITRE);
    verifie('ligne de titre avant l\'en-tête : ignorée, 6 lignes lues', pTitre.length === 6 && pTitre[0].event_title.includes('Transférer'), pTitre.length);

    // en-têtes ANGLAIS avec colonne Event ID → utilisé directement (pas besoin du titre)
    const CSV_EN = 'ID;Event;Event ID;Start Date;Order Date;Name;Email;Confirmation;Type\r\n' +
        '77001;Titre bidon;11285;1/20/27 9:29;12/10/26 23:34;Jean Dupont;jean.dupont@test.be;Confirmed;booking\r\n';
    const pEn = parserExportMecBookings(CSV_EN);
    verifie('en-têtes EN + « Event ID » : event_id direct 11285, statut CONFIRMED', pEn.length === 1 && pEn[0].event_id_direct === '11285' && pEn[0].status === 'CONFIRMED' && pEn[0].email === 'jean.dupont@test.be', pEn[0]);
    const rapEn = importerBookingsCsv(db, CSV_EN, { appliquer: false, notifier });
    verifie('import EN : event_id 11285 résolu SANS matching de titre (colonne Event ID)', rapEn.nonResolus.length === 0, rapEn.nonResolus);

    // encodage Windows-1252 (Excel « CSV » FR) : lireCsvFichier sniffe
    const latin1 = Buffer.from('ID;Événement;Nom;Email;Confirmation;Type\r\n1;Atelier à gogo;Jean;jean@x.be;Confirmé;booking\r\n', 'latin1');
    const fTmp = path.join(require('os').tmpdir(), 'import-latin1-test.csv');
    fs.writeFileSync(fTmp, latin1);
    const lu = lireCsvFichier(fTmp);
    verifie('fichier Latin-1252 : accents décodés (Événement lisible)', lu.includes('Événement') && !lu.includes('Ã'), lu.slice(0, 40));
    const pL = parserExportMecBookings(lu);
    verifie('CSV latin-1 parsé : 1 ligne, event_title « Atelier à gogo »', pL.length === 1 && pL[0].event_title === 'Atelier à gogo', pL[0] && pL[0].event_title);

    // erreur diagnostique : liste les colonnes détectées
    let msgErr = '';
    try { parserExportMecBookings('Foo;Bar;Baz;Qux;Quux\r\n1;2;3;4;5\r\n'); } catch (e) { msgErr = e.message; }
    verifie('erreur lisible : colonnes détectées + séparateur affichés', msgErr.includes("colonne 'ID' introuvable") && msgErr.includes('Foo | Bar | Baz | Qux | Quux') && msgErr.includes('";"'), msgErr.slice(0, 160));


    // ---- 6. v1.6.17 : résolution STRICTE par « Date et heure de début » (plusieurs modules, même titre) ----
    const { datesPossibles } = await import('../server/import-bookings.js');
    verifie('datesPossibles « 05/01/27 » → M/D 2027-05-01 ET D/M 2027-01-05', JSON.stringify(datesPossibles('05/01/27 9:30')) === JSON.stringify(['2027-05-01', '2027-01-05']), datesPossibles('05/01/27 9:30'));
    verifie('datesPossibles « 15/06/27 » → seule 2027-06-15 valide (mois 15 impossible en M/D)', JSON.stringify(datesPossibles('15/06/27 9:30')) === JSON.stringify(['2027-06-15']), datesPossibles('15/06/27 9:30'));
    verifie('« Je débute en informatique » + 05/01/27 (ambigu) → 11170 via D/M 2027-01-05, PAS 2027-05-01', resoudreEventId(db, { event_title: 'Je débute en informatique', dates_occ: datesPossibles('05/01/27 9:30') }) === '11170');
    verifie('« Je débute en informatique » + 05/10/26 → 10782 via D/M 2026-10-05 (module d\'octobre)', resoudreEventId(db, { event_title: 'Je débute en informatique', dates_occ: datesPossibles('05/10/26 9:30') }) === '10782');
    verifie('date hors de TOUTE formation du titre → null (non résolu, JAMAIS de repli sur la plus récente)', resoudreEventId(db, { event_title: 'Je débute en informatique', dates_occ: datesPossibles('15/06/27 9:30') }) === null);
    verifie('sans date : repli sur la plus récente du même titre (11170)', resoudreEventId(db, { event_title: 'Je débute en informatique', dates_occ: [] }) === '11170');
    const CSV_DATES = [HEADER,
        ligne({ id: '90006', event: 'Je débute en informatique', debut: '05/01/27 9:30', commande: '12/01/26 10:00', nom: 'A Un', email: 'a@x.be', confirmation: 'Confirmé' }),
        ligne({ id: '90007', event: 'Je débute en informatique', debut: '05/10/26 9:30', commande: '09/01/26 10:00', nom: 'B Deux', email: 'b@x.be', confirmation: 'Confirmé' }),
        ligne({ id: '90008', event: 'Je débute en informatique', debut: '15/06/27 9:30', commande: '12/01/26 10:00', nom: 'C Trois', email: 'c@x.be', confirmation: 'Confirmé' })
    ].join('\r\n');
    const rapD = importerBookingsCsv(db, CSV_DATES, { appliquer: true, notifier });
    const e6 = db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('90006').event_id;
    const e7 = db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('90007').event_id;
    const e8 = db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('90008').event_id;
    verifie('import apply : 90006 (05/01/27) → 11170, 90007 (05/10/26) → 10782, 90008 (15/06/27) → non résolu', e6 === '11170' && e7 === '10782' && e8 === '' && rapD.nonResolus.length === 1 && rapD.nonResolus[0].id === '90008', { e6, e7, e8, nr: rapD.nonResolus });

    console.log(`\n🏁 M13 : ${ok}/${tout} tests OK`);
} catch (e) {
    console.log('❌ EXCEPTION', e);
    tout++;
}
process.exit(ok === tout ? 0 : 1);
