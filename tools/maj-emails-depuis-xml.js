#!/usr/bin/env node
/**
 * Gimaweb — backfill des champs vides (e-mail/adresse/tél/CP) depuis un
 * ré-export XML de l'ancienne base Access (cf. PR #84 / v1.6.10).
 *
 * Contexte : à l'import initial, l'export Access encode les « @ » en &#64; ;
 * avec l'ancien code, ces e-mails étaient marqués illisibles et stockés NULL.
 * L'import en masse ignore les member_no existants → ce script met à jour
 * UNIQUEMENT les champs vides des membres existants (jamais d'écrasement).
 *
 * Usage :
 *   node tools/maj-emails-depuis-xml.js <gimaweb.db> <export-access.xml>            # dry-run : rapport seul
 *   node tools/maj-emails-depuis-xml.js <gimaweb.db> <export-access.xml> --apply    # écrit les corrections
 *
 * Exemple prod (depuis /opt/gimaweb) :
 *   node tools/maj-emails-depuis-xml.js data/gimaweb.db /tmp/membres-access.xml
 *   node tools/maj-emails-depuis-xml.js data/gimaweb.db /tmp/membres-access.xml --apply
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { majChampsVidesDepuisXml } from '../server/import-xml.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const APPLY = process.argv.includes('--apply');
const argDb = process.argv.find((a) => a.endsWith('.db'));
const argXml = process.argv.find((a) => a.endsWith('.xml'));
const DB_PATH = argDb || process.env.DB_PATH || path.join(process.cwd(), 'data', 'gimaweb.db');

if (!argDb || !argXml) {
    console.error('Usage : node tools/maj-emails-depuis-xml.js <gimaweb.db> <export-access.xml> [--apply]');
    process.exit(1);
}
if (!fs.existsSync(DB_PATH)) { console.error(`Base introuvable : ${DB_PATH}`); process.exit(1); }
if (!fs.existsSync(argXml)) { console.error(`XML introuvable : ${argXml}`); process.exit(1); }

const texte = fs.readFileSync(argXml, 'utf8');
const db = new Database(DB_PATH, { readonly: !APPLY });

const res = majChampsVidesDepuisXml(db, texte, { appliquer: APPLY });

console.log('---');
console.log(`base           : ${DB_PATH}`);
console.log(`xml            : ${argXml}`);
console.log(`mode           : ${APPLY ? 'APPLY (écriture)' : 'DRY-RUN (aucune écriture)'}`);
console.log(`fiches analysées: ${res.analyses}`);
console.log(`membres à maj  : ${res.maj}`);
console.log(`avertissements  : ${JSON.stringify(res.avertissements)}`);
for (const c of res.changements) {
    const diffs = Object.entries(c.vers).filter(([k, v]) => v !== c.de[k]).map(([k, v]) => `${k}: ${JSON.stringify(c.de[k])} → ${JSON.stringify(v)}`);
    console.log(`  #${c.member_no} : ${diffs.join(' | ')}`);
}
if (res.changements.length < res.maj) console.log(`  … et ${res.maj - res.changements.length} autre(s)`);
db.close();
