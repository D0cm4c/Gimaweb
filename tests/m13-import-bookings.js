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

    // ---- 7. v1.6.18 : champs perso du formulaire (reg) → details + fiche membre + doublons ----
    const core = await import('../server/bookings-core.js');
    const { ageDepuisNaissance, appliquerUpsert } = core;
    const ligneReg = (o) => {
        const r = new Array(32).fill('');
        r[0] = o.id; r[1] = o.event; r[2] = o.debut || ''; r[5] = o.commande || '';
        r[11] = o.nom || ''; r[12] = o.email || ''; r[14] = o.confirmation || 'Confirmé';
        r[21] = o.membre || ''; r[22] = o.naissance || ''; r[23] = o.adresse || '';
        r[24] = o.cp || ''; r[25] = o.tel || ''; r[26] = o.genre || ''; r[27] = o.statut || '';
        r[31] = 'booking';
        return r.map((v) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(',');
    };
    // ligne fidèle à la capture réelle (ID 10745 : De Weerdt Vanessa, 29/08/1971, 8 Avenue Ducpétiaux, 1060, 479516402, F, CPAS)
    const CSV_REG = [HEADER,
        ligneReg({ id: '91001', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/10/26 23:34', nom: 'Jean Dupont', email: 'jean.dupont@test.be', membre: 'ADW-1234', naissance: '29/08/1971', adresse: '8 Avenue Ducpétiaux Saint-Gilles', cp: '1060', tel: '479516402', genre: 'F', statut: 'CPAS' }),
        ligneReg({ id: '91002', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/11/26 8:02', nom: 'Marie Martin', email: 'marie.martin@test.be', membre: 'ADW-777', naissance: '-', adresse: '---', cp: '', tel: '', genre: '', statut: '' })
    ].join('\r\n');
    const pReg = parserExportMecBookings(CSV_REG);
    verifie('reg : ligne type capture réelle → naissance/adresse/cp/tel/genre/statut lus', pReg[0].reg.naissance === '29/08/1971' && pReg[0].reg.adresse === '8 Avenue Ducpétiaux Saint-Gilles' && pReg[0].reg.cp === '1060' && pReg[0].reg.tel === '479516402' && pReg[0].reg.genre === 'F' && pReg[0].reg.statut === 'CPAS', pReg[0].reg);
    verifie('reg : placeholders -/--- → champs vides', Object.values(pReg[1].reg).every((v) => v === ''), pReg[1].reg);
    verifie('reg : la colonne « Statut » du bloc perso n\'est PAS prise pour la confirmation', pReg[0].status === 'CONFIRMED' && pReg[1].status === 'CONFIRMED', [pReg[0].status, pReg[1].status]);

    // m1 a déjà un téléphone renseigné → 1er import : PAS d'écrasement
    db.prepare("UPDATE members SET phone = '0499/000 000' WHERE id = 'm1'").run();
    const rapR = importerBookingsCsv(db, CSV_REG, { appliquer: true, notifier });
    const det1 = JSON.parse(db.prepare('SELECT details FROM bookings_remote WHERE id = ?').get('91001').details);
    verifie('details persistés en JSON (evenement + date_occ + reg)', det1.evenement.includes('Transférer') && det1.date_occ === '2027-01-20' && det1.reg && det1.reg.statut === 'CPAS' && det1.reg.naissance === '29/08/1971', det1);
    const m1 = db.prepare('SELECT * FROM members WHERE id = ?').get('m1');
    verifie('auto-link 91001 → m1 (n° membre) + champs vides remplis depuis le formulaire (âge depuis naissance, adresse, CP, genre, statut)', m1.age === ageDepuisNaissance('29/08/1971') && m1.address === '8 Avenue Ducpétiaux Saint-Gilles' && m1.postal_code === '1060' && m1.gender === 'F' && m1.social_status === 'cpas', m1);
    verifie('1er import : téléphone EXISTANT conservé (jamais d\'écrasement à la 1re liaison)', m1.phone === '0499/000 000', m1.phone);
    verifie('rapport : champsMembresRemplis compté (>=5)', (rapR.champsMembresRemplis || 0) >= 5, rapR.champsMembresRemplis);
    const det2 = JSON.parse(db.prepare('SELECT details FROM bookings_remote WHERE id = ?').get('91002').details);
    verifie('placeholders → details SANS bloc reg (pas de reg vide)', !det2.reg, det2);

    // ré-import du MÊME id, téléphone changé dans le CSV → doublon → MAJ du membre
    const CSV_REG2 = [HEADER, ligneReg({ id: '91001', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/10/26 23:34', nom: 'Jean Dupont', email: 'jean.dupont@test.be', membre: 'ADW-1234', naissance: '29/08/1971', adresse: '8 Avenue Ducpétiaux Saint-Gilles', cp: '1060', tel: '0479516402', genre: 'F', statut: 'CPAS' })].join('\r\n');
    const rapR2 = importerBookingsCsv(db, CSV_REG2, { appliquer: true, notifier });
    const m1b = db.prepare('SELECT * FROM members WHERE id = ?').get('m1');
    verifie('DOUBLON (ré-import même ID) : maj=1 et téléphone MIS À JOUR depuis le CSV', rapR2.maj === 1 && m1b.phone === '0479516402' && (rapR2.champsMembresMaj || 0) >= 1, { maj: rapR2.maj, majChamps: rapR2.champsMembresMaj, phone: m1b.phone });
    verifie('rapport : champsMembresRemplis est un NOMBRE (pas NaN) côté doublon', Number.isFinite(rapR2.champsMembresRemplis), rapR2.champsMembresRemplis);

    // COALESCE : un upsert SANS details (ex. pull plugin) ne les efface pas
    appliquerUpsert(db, [{ id: '91001', event_id: '11285', member_no: 1234, first_name: 'Jean', last_name: 'Dupont', email: 'jean.dupont@test.be', booked_at: '2026-12-10 23:34:00', status: 'CONFIRMED' }]);
    verifie('upsert sans details → details CONSERVÉS (COALESCE)', !!db.prepare('SELECT details FROM bookings_remote WHERE id = ?').get('91001').details);

    // déplacement d'inscription : 91003 d'abord résolu sur f3 (2026), ré-importé avec la date 2027 → f2
    db.prepare("INSERT INTO members (id, first_name, last_name, email, member_no, start_date) VALUES ('m3', 'Luc', 'Test', 'luc@test.be', 555, '2022-01-01')").run();
    const CSV_A = [HEADER, ligneReg({ id: '91003', event: 'Je débute en informatique', debut: '05/10/26 9:30', commande: '09/01/26 10:00', nom: 'Luc Test', email: 'luc@test.be', membre: 'ADW-555' })].join('\r\n');
    importerBookingsCsv(db, CSV_A, { appliquer: true, notifier });
    verifie('91003 d\'abord résolu 10782 (f3) et inscrit à f3', db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('91003').event_id === '10782' && !!db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f3', 'm3'));
    const CSV_B = [HEADER, ligneReg({ id: '91003', event: 'Je débute en informatique', debut: '05/01/27 9:30', commande: '09/01/26 10:00', nom: 'Luc Test', email: 'luc@test.be', membre: 'ADW-555' })].join('\r\n');
    const rapM = importerBookingsCsv(db, CSV_B, { appliquer: true, notifier });
    verifie('ré-import 91003 (autre date) → event_id 11170 + inscription DÉPLACÉE f3→f2 (inscriptionsDeplacees=1)', rapM.inscriptionsDeplacees === 1 && db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('91003').event_id === '11170' && !!db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f2', 'm3') && !db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f3', 'm3'), { depl: rapM.inscriptionsDeplacees });

    // résa ignorée (formation inconnue) que le ré-import résout → reprise dans la file puis auto-liée
    const CSV_IGN = [HEADER, ligneReg({ id: '91004', event: 'Titre Inconnu X', debut: '1/20/27 9:29', commande: '12/10/26 23:34', nom: 'Jean Dupont', email: 'jean.dupont@test.be', membre: 'ADW-1234' })].join('\r\n');
    importerBookingsCsv(db, CSV_IGN, { appliquer: true, notifier });
    const bIgn = db.prepare('SELECT * FROM bookings_remote WHERE id = ?').get('91004');
    verifie('91004 titre inconnu + match certain → ignoré (formation inconnue)', bIgn.processed === 1 && bIgn.processed_action === 'ignored', { p: bIgn.processed, a: bIgn.processed_action });
    const CSV_IGN2 = [HEADER, ligneReg({ id: '91004', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:29', commande: '12/10/26 23:34', nom: 'Jean Dupont', email: 'jean.dupont@test.be', membre: 'ADW-1234' })].join('\r\n');
    const rapIgn = importerBookingsCsv(db, CSV_IGN2, { appliquer: true, notifier });
    const bIgn2 = db.prepare('SELECT * FROM bookings_remote WHERE id = ?').get('91004');
    verifie('ré-import 91004 titre connu → reprisIgnores=1 + auto-rattachement + inscrit à f1', rapIgn.reprisIgnores === 1 && bIgn2.processed === 1 && bIgn2.processed_action === 'auto_linked' && !!db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f1', 'm1'), { repris: rapIgn.reprisIgnores, a: bIgn2.processed_action });

    // ---- 8. v1.6.19 : inscription supprimée localement (bouton ✖) → le ré-import la RESTAURE ----
    // 91001 est auto-rattaché à m1 sur f1 (event 11285) ; on supprime la ligne comme le bouton ✖ de formation.html
    db.prepare('DELETE FROM formations_members WHERE formation_id = ? AND member_id = ?').run('f1', 'm1');
    verifie('préparation : inscription de m1 sur f1 supprimée (simule le ✖)', !db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f1', 'm1'));
    const rapRep = importerBookingsCsv(db, CSV_REG2, { appliquer: true, notifier }); // CSV_REG2 = 91001 seul, doublon
    verifie('ré-import du doublon 91001 : inscription RESTAURÉE sur f1 (inscriptionsReparees=1)', rapRep.inscriptionsReparees === 1 && !!db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f1', 'm1'), { rep: rapRep.inscriptionsReparees });
    verifie('notification inscription_reparee émise', notifs.some((n) => n.type === 'inscription_reparee' && /91001/.test(n.message)));
    const rapRep2 = importerBookingsCsv(db, CSV_REG2, { appliquer: true, notifier });
    verifie('ré-import suivant : rien à réparer (déjà inscrit, inscriptionsReparees=0)', (rapRep2.inscriptionsReparees || 0) === 0, rapRep2.inscriptionsReparees);

    // ---- 9. v1.6.20 : correspondance « Date et heure de début » STRICTE (plus de pile-up 29-pour-8) ----
    db.prepare("INSERT INTO members (id, first_name, last_name, email, member_no, start_date) VALUES ('m4','Anna','Net','anna@test.be',888,'2023-01-01')").run();
    // deux modules de même titre SANS formation_dates (sync sans clé MEC) : f6 fév, f7 mai
    db.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f6','12001','Atelier Réseaux','2027-02-01')").run();
    db.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f7','12002','Atelier Réseaux','2027-05-01')").run();
    verifie('date seule sans heure « 05/01/2027 » → les 2 interprétations', JSON.stringify(datesPossibles('05/01/2027')) === JSON.stringify(['2027-05-01', '2027-01-05']), datesPossibles('05/01/2027'));
    verifie('colonne date présente + cellule vide → null (strict, JAMAIS le plus récent)', resoudreEventId(db, { event_title: 'Je débute en informatique', colonneDate: true, date_brute: '', dates_occ: [] }) === null);
    verifie('plage ambiguë (f6 ET f7 couvrent 15/06/2027) → null', resoudreEventId(db, { event_title: 'Atelier Réseaux', colonneDate: true, date_brute: '15/06/2027 9:30', dates_occ: datesPossibles('15/06/2027 9:30') }) === null);
    verifie('plage unique (15/03/2027 couvert par f6 seul) → 12001', resoudreEventId(db, { event_title: 'Atelier Réseaux', colonneDate: true, date_brute: '15/03/2027 9:30', dates_occ: datesPossibles('15/03/2027 9:30') }) === '12001');
    verifie('date exacte prioritaire sur la plage : 05/01/27 → 11170 (f2, fd2) même avec f6/f7 présents', resoudreEventId(db, { event_title: 'Je débute en informatique', colonneDate: true, date_brute: '05/01/27 9:30', dates_occ: datesPossibles('05/01/27 9:30') }) === '11170');

    // pollution existante : 91006 rattachée à m4 sur f1, puis ré-import avec une date qui ne correspond à rien
    const CSV_91006 = [HEADER, ligneReg({ id: '91006', event: 'Transférer et classer vos photos !', debut: '1/20/27 9:30', commande: '12/10/26 23:34', nom: 'Anna Net', email: 'anna@test.be', membre: 'ADW-888' })].join('\r\n');
    importerBookingsCsv(db, CSV_91006, { appliquer: true, notifier });
    verifie('91006 → 11285 et m4 inscrit à f1', db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('91006').event_id === '11285' && !!db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f1', 'm4'));
    const CSV_91006B = [HEADER, ligneReg({ id: '91006', event: 'Transférer et classer vos photos !', debut: '15/06/27 9:30', commande: '12/10/26 23:34', nom: 'Anna Net', email: 'anna@test.be', membre: 'ADW-888' })].join('\r\n');
    const rapNR = importerBookingsCsv(db, CSV_91006B, { appliquer: true, notifier });
    verifie('v1.6.22 ré-import 91006 avec date sans correspondance → event_id CONSERVÉ (11285), JAMAIS vidé', db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('91006').event_id === '11285', db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('91006'));
    verifie('... inscription de m4 sur f1 CONSERVÉE et 91006 PAS dans nonResolus (anti « plus personne d\'inscrit »)', !!db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f1', 'm4') && !rapNR.nonResolus.some((n) => n.id === '91006'), rapNR.nonResolus);

    // ---- 10. v1.6.21 : non résolu + date PASSÉE = vieille résa (event hors fenêtre) → classée + auto-ignorée ----
    const CSV_P = [HEADER, ligneReg({ id: '92001', event: 'Transférer et classer vos photos !', debut: '10/10/2025 9:30', commande: '01/10/2025 8:00', nom: 'Vieux Cas', email: 'vieux@test.be', membre: '' })].join('\r\n');
    const rapP = importerBookingsCsv(db, CSV_P, { appliquer: true, notifier });
    const bP = db.prepare('SELECT processed, processed_action FROM bookings_remote WHERE id = ?').get('92001');
    verifie('date passée 10/10/2025 non résolue → flag passee + nonResolusPassees=1', rapP.nonResolusPassees === 1 && rapP.nonResolus[0].passee === true && rapP.nonResolus[0].id === '92001', rapP.nonResolus);
    verifie('... et auto-ignorée (ignored_passe, hors de la file de revue)', bP.processed === 1 && bP.processed_action === 'ignored_passe' && rapP.ignoresPassees === 1, { a: bP.processed_action, ig: rapP.ignoresPassees });
    const b8 = db.prepare('SELECT processed FROM bookings_remote WHERE id = ?').get('90008');
    verifie('date FUTURE non résolue (90008, 15/06/2027) → PAS passée, reste en file de revue (processed=0)', b8.processed === 0 && rapD.nonResolus.find((n) => n.id === '90008').passee === false, { p: b8.processed });

    // ---- 11. v1.6.22 : correspondance MOIS/JOUR sur start_date (extraits « 15 juin » sans année → 2026) ----
    db.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f8','12003','Atelier Confiance','2026-06-15')").run(); // année 2026 = artefact extrait sans année, PAS de formation_dates
    db.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f9','12004','Atelier Confiance','2025-06-15')").run();
    verifie('mois/jour : 15/06/2027 → f8 malgré start_date 2026-06-15 (plage seule l\'aurait raté en 2028)', resoudreEventId(db, { event_title: 'Atelier Confiance', colonneDate: true, date_brute: '15/06/2027 9:30', dates_occ: datesPossibles('15/06/2027 9:30') }) === '12003');
    verifie('mois/jour hors plage et ambigu (15/06/2028, 2 candidats) → null (non résolu, jamais de repli)', resoudreEventId(db, { event_title: 'Atelier Confiance', colonneDate: true, date_brute: '15/06/2028 9:30', dates_occ: datesPossibles('15/06/2028 9:30') }) === null);
    verifie('date exacte prioritaire sur mois/jour : 05/01/27 → 11170 (f2 a des formation_dates)', resoudreEventId(db, { event_title: 'Je débute en informatique', colonneDate: true, date_brute: '05/01/27 9:30', dates_occ: datesPossibles('05/01/27 9:30') }) === '11170');

    // v1.6.22 : doublon non résolu à date PASSÉE → event_id vidé + inscription détachée (event hors fenêtre)
    const CSV_91006C = [HEADER, ligneReg({ id: '91006', event: 'Transférer et classer vos photos !', debut: '15/06/2025 9:30', commande: '12/10/26 23:34', nom: 'Anna Net', email: 'anna@test.be', membre: 'ADW-888' })].join('\r\n');
    const rapNR2 = importerBookingsCsv(db, CSV_91006C, { appliquer: true, notifier });
    verifie('doublon non résolu + date PASSÉE (15/06/2025) → event_id vidé + inscription DÉTACHÉE (versNonResolus=1)', rapNR2.versNonResolus === 1 && db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('91006').event_id === '' && !db.prepare('SELECT id FROM formations_members WHERE formation_id = ? AND member_id = ?').get('f1', 'm4'), { vnr: rapNR2.versNonResolus });

    // ---- 12. v1.6.23 : normalisation des titres insensible aux accents + diagnostic du rapport ----
    const { normaliserTitre } = await import('../server/api-formations.js');
    verifie('normaliserTitre insensible aux accents : « débute » == « debute »', normaliserTitre('Je débute en informatique') === normaliserTitre('Je debute en informatique'));
    verifie('normaliserTitre apostrophe : « qu\'Internet » → « quinternet » des deux côtés', normaliserTitre("Ce qu'Internet sait") === normaliserTitre('Ce qu’Internet sait'));
    verifie('rapport : formationsEnBase / formationsAvecDates présents', rapP.formationsEnBase >= 5 && rapP.formationsAvecDates >= 3, { fe: rapP.formationsEnBase, fad: rapP.formationsAvecDates });
    verifie('nonResolus : flag titreConnu (90008 titre connu → true ; titre bidon → false)', rapD.nonResolus.find((n) => n.id === '90008').titreConnu === true);
    const CSV_TITRE_INCONNU = [HEADER, ligneReg({ id: '93001', event: 'Formation Nulle Part Ailleurs', debut: '1/20/27 9:30', commande: '12/10/26 23:34', nom: 'X Y', email: 'xy@x.be', membre: '' })].join('\r\n');
    const rapT = importerBookingsCsv(db, CSV_TITRE_INCONNU, { appliquer: false, notifier });
    verifie('titre inconnu en base → nonResolus[0].titreConnu === false (diagnostic modale)', rapT.nonResolus.length === 1 && rapT.nonResolus[0].titreConnu === false, rapT.nonResolus);

    // ---- 13. v1.6.24 : dates au format ISO « 2027-01-20 09:30:00 » (vrai export MEC récent, séparateur TAB) ----
    verifie('date ISO avec heure → 2027-01-20 (une seule interprétation)', JSON.stringify(datesPossibles('2027-01-20 09:30:00')) === JSON.stringify(['2027-01-20']), datesPossibles('2027-01-20 09:30:00'));
    verifie('date ISO seule → 2027-01-20', JSON.stringify(datesPossibles('2027-01-20')) === JSON.stringify(['2027-01-20']));
    const CSV_ISO = 'ID\tÉvénement\t"Date et heure de début"\t"Date de commande"\tNom\tEmail\t"Numéro de membre (Optionnel)"\tConfirmation\tType\r\n' +
        '94001\tTransférer et classer vos photos !\t"2027-01-20 09:30:00"\t"2026-12-10 23:34:27"\tJean Dupont\tjean.dupont@test.be\tADW-1234\tConfirmé\tbooking\r\n';
    const pIso = parserExportMecBookings(CSV_ISO);
    verifie('CSV TAB + ISO : séparateur tab, 1 ligne, date_occ 2027-01-20, membre 1234', pIso.separateur === '\t' && pIso.length === 1 && pIso[0].date_occ === '2027-01-20' && pIso[0].member_no === 1234 && pIso[0].booked_at === '2026-12-10 23:34:00', pIso[0] && { sep: pIso.separateur, d: pIso[0].date_occ, ba: pIso[0].booked_at, m: pIso[0].member_no });
    const rapIso = importerBookingsCsv(db, CSV_ISO, { appliquer: true, notifier });
    verifie('import ISO : 94001 → 11285 (exact par date ISO) + auto-lié m1', db.prepare('SELECT event_id FROM bookings_remote WHERE id = ?').get('94001').event_id === '11285' && rapIso.autoLies === 1, rapIso);

    console.log(`\n🏁 M13 : ${ok}/${tout} tests OK`);
} catch (e) {
    console.log('❌ EXCEPTION', e);
    tout++;
}
process.exit(ok === tout ? 0 : 1);
