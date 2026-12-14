#!/usr/bin/env node
/**
 * Gimaweb — réparation des e-mails membres déjà en base (bug import XML, cf. PR #84).
 *
 * Avant le fix, les entités XML des valeurs n'étaient pas décodées à l'import :
 * e-mails type "jean&#64;example.be" perdus ou corrompus en base.
 *
 * Ce script rejoue le décodage (mêmes règles que server/import-xml.js) sur
 * members.email et répare les valeurs corrigibles.
 *
 * Usage :
 *   node tools/reparer-emails.cjs [chemin.db]            # dry-run (rapport seul)
 *   node tools/reparer-emails.cjs [chemin.db] --apply    # écrit les corrections
 *   DB_PATH=/chemin/gimaweb.db node tools/reparer-emails.cjs --apply
 *
 * Sans --apply : aucune écriture, juste le rapport.
 */
const path = require('path');
const fs = require('fs');

const APPLY = process.argv.includes('--apply');
const argDb = process.argv.find((a) => a.endsWith('.db'));
const DB_PATH = argDb || process.env.DB_PATH || path.join(__dirname, '..', 'data', 'gimaweb.db');

if (!fs.existsSync(DB_PATH)) {
    console.error(`Base introuvable : ${DB_PATH}`);
    process.exit(1);
}

// Mêmes règles que server/import-xml.js (PR #84)
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const decoderTag = (s) => String(s).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
const decodeEntites = (s) => String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const nettoyerEmail = (v) => {
    const s = decodeEntites(decoderTag(v)).replace(/\s+/g, ' ').split('#')[0].trim();
    const m = s.match(EMAIL_RE);
    return m ? m[0] : '';
};

const Database = require('better-sqlite3');
const db = new Database(DB_PATH, { readonly: !APPLY });

const rows = db.prepare('SELECT id, member_no, first_name, last_name, email FROM members').all();
let total = rows.length;
let avecEmail = 0;
let corriges = 0;
let inchanges = 0;
let invalides = [];

const maj = db.prepare('UPDATE members SET email = ? WHERE id = ?');
const tx = db.transaction(() => {
    for (const r of rows) {
        if (!r.email) continue;
        avecEmail++;
        const propre = nettoyerEmail(r.email);
        if (!propre) {
            invalides.push(`${r.member_no} ${r.first_name} ${r.last_name} : ${JSON.stringify(r.email)}`);
            continue;
        }
        if (propre !== r.email) {
            corriges++;
            if (APPLY) maj.run(propre, r.id);
            if (corriges <= 20) console.log(`  ${r.member_no} : ${JSON.stringify(r.email)} → ${JSON.stringify(propre)}`);
        } else {
            inchanges++;
        }
    }
});

if (APPLY) tx();

console.log('---');
console.log(`base           : ${DB_PATH}`);
console.log(`mode           : ${APPLY ? 'APPLY (écriture)' : 'DRY-RUN (aucune écriture)'}`);
console.log(`membres        : ${total}`);
console.log(`avec email     : ${avecEmail}`);
console.log(`emails corrigés: ${corriges}`);
console.log(`déjà propres   : ${inchanges}`);
console.log(`irrécupérables : ${invalides.length}`);
invalides.slice(0, 20).forEach((l) => console.log('  ⚠ ' + l));
if (!APPLY && corriges > 0) console.log('\nRelancer avec --apply pour écrire les corrections.');
db.close();
