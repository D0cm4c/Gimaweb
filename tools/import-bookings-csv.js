#!/usr/bin/env node
/**
 * Gimaweb — import MANUEL des réservations du site depuis un export CSV MEC « Bookings »
 * (tant que le plugin WP n'est pas déployé, le pull auto /api/bookings/sync-pull est
 * indisponible ; on exporte à la main depuis l'admin MEC : Bookings → Export CSV).
 *
 * IDEMPOTENT : la clé naturelle est l'ID de réservation MEC (colonne « ID » du CSV) —
 * ré-importer le même fichier (ou un fichier qui le recouvre) ne crée AUCUN doublon :
 * les IDs déjà connus sont seulement mis à jour.
 *
 * Usage :
 *   node tools/import-bookings-csv.js <gimaweb.db> <export-bookings.csv>            # dry-run : rapport seul
 *   node tools/import-bookings-csv.js <gimaweb.db> <export-bookings.csv> --apply    # écrit en base
 *
 * Exemple prod (depuis /opt/gimaweb) :
 *   node tools/import-bookings-csv.js data/gimaweb.db /tmp/bookings-exemple.csv
 *   node tools/import-bookings-csv.js data/gimaweb.db /tmp/bookings-exemple.csv --apply
 *
 * Le CSV ne contient que le TITRE de l'événement (pas l'event_id) : résolution par titre
 * normalisé + date d'occurrence contre les formations déjà syncées (les « nonResolus » sont
 * listés dans le rapport). Le champ « Numéro de membre » n'est retenu que s'il ressemble à
 * un n° (≥ 3 chiffres, préfixe ADW optionnel) — jamais une adresse (garde v1.6.8).
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { importerBookingsCsv, lireCsvFichier } from '../server/import-bookings.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const APPLY = process.argv.includes('--apply');
const argDb = process.argv.find((a) => a.endsWith('.db'));
const argCsv = process.argv.find((a) => a.endsWith('.csv'));
const DB_PATH = argDb || process.env.DB_PATH || path.join(process.cwd(), 'data', 'gimaweb.db');

if (!argDb || !argCsv) {
    console.error('Usage : node tools/import-bookings-csv.js <gimaweb.db> <export-bookings.csv> [--apply]');
    process.exit(1);
}
if (!fs.existsSync(DB_PATH)) { console.error(`Base introuvable : ${DB_PATH}`); process.exit(1); }
if (!fs.existsSync(argCsv)) { console.error(`CSV introuvable : ${argCsv}`); process.exit(1); }

const texte = lireCsvFichier(argCsv); // v1.6.16 : sniff UTF-8 strict, sinon Windows-1252 (Excel FR)
const db = new Database(DB_PATH, { readonly: !APPLY });
const notifier = (type, message) => console.log(`  [notif:${type}] ${message}`);

const res = importerBookingsCsv(db, texte, { appliquer: APPLY, notifier });

console.log('---');
console.log(`base           : ${DB_PATH}`);
console.log(`csv            : ${argCsv}`);
console.log(`mode           : ${APPLY ? 'APPLY (écriture)' : 'DRY-RUN (aucune écriture)'}`);
console.log(`lignes lues    : ${res.lus}`);
console.log(`lignes utiles  : ${res.lignesUtiles}`);
console.log(`ajoutées       : ${res.ajoutes}`);
console.log(`déjà connues (maj, pas de doublon) : ${res.maj}`);
console.log(`doublons dans le fichier : ${res.doublonsFichier}`);
if (res.autoLies !== undefined) console.log(`rattachements auto (n° membre / email) : ${res.autoLies}`);
if (res.desinscriptions !== undefined) console.log(`désinscriptions (annulations site) : ${res.desinscriptions}`);
if (res.nonResolus.length) {
    console.log(`événements NON résolus (${res.nonResolus.length}) :`);
    for (const n of res.nonResolus) console.log(`  #${n.id} : « ${n.evenement} » (${n.date || 'date ?'}) — vérifie le titre côté formation syncée`);
}
if (res.avertissements.length) {
    console.log(`avertissements (${res.avertissements.length}) :`);
    for (const a of res.avertissements) console.log(`  #${a.id} ${a.champ}=${JSON.stringify(a.valeur)} — ${a.raison}`);
}
db.close();
