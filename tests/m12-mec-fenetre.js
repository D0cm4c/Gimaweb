// Test fonctionnel M12 (v1.6.13) : avec une clé MEC, le filtre fenêtre (à venir + 20
// dernières passées) s'applique APRÈS la fusion avec l'API MEC native (mec/v1.0,
// header « mec-token ») — sinon un extrait sans année (« 25 janvier » → 2026) fait jeter
// la formation AVANT que l'API MEC ne révèle ses vraies occurrences 2027.
// Scénario = prod : event 11170 « Je débute en informatique » (extrait sans année, comme
// le live), 1 événement futur 501, 25 anciens événements 6xx (25 derniers jours).
//   sans clé  -> 11170 ABSENT (parseur : 2026, hors top-20 passés), 21 formations
//   avec clé  -> 11170 PRÉSENT, start_date 2027-01-05, 6 dates, sourceMec, plugin non appelé, 22 formations
//   clé révoquée -> repli silencieux, 11170 absent, 21 formations
import http from 'http';
import { fileURLToPath } from 'url';

const PORT = 32996;
const CLE = 'cle-test-mec-1234567890';

// mec.js lit WP_BASE/MEC_API_BASE/ADW_LABELS_URL au chargement du module : env AVANT l'import
process.env.WP_BASE = `http://127.0.0.1:${PORT}/wp-json/wp/v2`;
process.env.MEC_API_BASE = `http://127.0.0.1:${PORT}/wp-json/mec/v1.0`;
process.env.ADW_LABELS_URL = `http://127.0.0.1:${PORT}/labels-plugin`;
process.env.ADW_RSS_URL = `http://127.0.0.1:${PORT}/feed`;

const MOIS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const frDate = (d) => `Le ${d.getUTCDate()} ${MOIS_FR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const AUJ = new Date();

// 25 anciens événements sur les 25 derniers jours (toujours passés, tous plus récents
// que le 5 janvier de l'année courante = date parsée de l'extrait sans année de 11170)
const anciens = [];
for (let i = 0; i < 25; i++) {
    const d = new Date(Date.UTC(AUJ.getUTCFullYear(), AUJ.getUTCMonth(), AUJ.getUTCDate()) - (i + 1) * 86400000);
    anciens.push({
        id: 600 + i,
        date: d.toISOString().slice(0, 10),
        link: `https://atelierduweb.be/formation/ancien-${600 + i}/`,
        title: { rendered: `Ancien atelier ${600 + i}` },
        excerpt: { rendered: `<p>Dates : ${frDate(d)} ⏰ Horaires : de 9h30 à 12h30</p>` },
        mec_category: [22]
    });
}

// Event 11170 EXACTEMENT comme le live : extrait « …05, 11, 12, 18, 19, 25 janvier » SANS année
const wpEvents = [
    {
        id: 11170,
        date: '2026-11-18',
        link: 'https://atelierduweb.be/formation/je-debute-en-informatique-119-351/',
        title: { rendered: 'Je d&eacute;bute en informatique' },
        excerpt: { rendered: '<p>⏳ Durée : 6 demis-jours 📅 Dates : Les lundis &amp; mardis 05, 11, 12, 18, 19, 25 janvier ⏰ Horaires : de 9h30 à 12h30 Vous débutez…</p>' },
        mec_category: [30, 37]
    },
    {
        id: 501,
        date: '2027-02-01',
        link: 'https://atelierduweb.be/formation/initiation-api/',
        title: { rendered: 'Initiation API' },
        excerpt: { rendered: '<p>Durée : 2 Matinées Dates : Le 10 mars 2027 Horaires : De 9h30 à 12h30</p>' },
        mec_category: [22]
    },
    ...anciens
];

const occ = (date, ampm = 'AM') => ({ start: { date, hour: '09', minutes: '30', ampm, timestamp: 1 }, end: {}, allday: '0', past: 0 });
const OCC_11170 = ['2027-01-05', '2027-01-11', '2027-01-12', '2027-01-18', '2027-01-19', '2027-01-25'].map((d) => occ(d));

let teteRecue = '';
let hitsLabels = 0;

const mock = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    res.setHeader('Content-Type', 'application/json');
    if (p === '/labels-plugin') { hitsLabels++; res.statusCode = 404; return res.end('{}'); }
    if (p === '/feed') { res.statusCode = 404; return res.end(''); }
    if (p.startsWith('/wp-json/wp/v2/mec_category')) {
        return res.end(JSON.stringify([{ id: 22, name: 'Ateliers' }, { id: 30, name: 'Formations' }, { id: 37, name: 'Je débute en informatique' }]));
    }
    if (p.startsWith('/wp-json/wp/v2/mec-events')) {
        return res.end(JSON.stringify(wpEvents));
    }
    if (p.startsWith('/wp-json/mec/v1.0')) {
        teteRecue = req.headers['mec-token'] || '';
        if (teteRecue !== CLE) { // comme le live : HTTP 500 invalid_api_token (pas 401)
            res.statusCode = 500;
            return res.end(JSON.stringify({ code: 'invalid_api_token', message: 'Invalid API Token!', data: null }));
        }
        if (p === '/wp-json/mec/v1.0/events') {
            // index MEC : fenêtre d'environ 4 semaines — seul 501 y est ; 11170 est HORS fenêtre
            return res.end(JSON.stringify({
                events: {
                    '2027-03-10': [{
                        ID: 501,
                        date: { start: { date: '2027-03-10', hour: '09', minutes: '30', ampm: 'am', timestamp: 1 }, end: {} },
                        data: {
                            ID: 501, title: 'Initiation à l&rsquo;API MEC', content: '<p>Formation test</p>',
                            permalink: 'https://atelierduweb.be/formation/initiation-api-mec/',
                            meta: { mec_cost: '15', mec_allday: '0' },
                            mec: { days: '2027-03-10:2027-03-10:09-30-AM:12-30-PM' },
                            time: { start: '9h30', end: '12h30' },
                            tickets: {}, categories: { '22': { id: 22, name: 'Ateliers' } },
                            labels: { '73': { id: 73, name: 'Niveau débutant' } },
                            locations: { '24': { id: 24, name: "L'Atelier du web" } },
                            organizers: { '190': { id: 190, name: 'Matthieu' } }
                        }
                    }]
                },
                pagination: { next_date: '2027-03-10', next_offset: 1, has_more_events: true, found: 1 }
            }));
        }
        let m = p.match(/^\/wp-json\/mec\/v1\.0\/events\/(\d+)\/next-occurrences$/);
        if (m) {
            const id = m[1];
            if (id === '11170') return res.end(JSON.stringify({ success: 1, occurrences: OCC_11170 }));
            if (id === '501') return res.end(JSON.stringify({ success: 1, occurrences: [occ('2027-03-10')] }));
            return res.end(JSON.stringify({ success: 1, occurrences: [] })); // anciens : plus rien à venir
        }
        m = p.match(/^\/wp-json\/mec\/v1\.0\/events\/(\d+)$/);
        if (m) {
            const id = m[1];
            if (id === '11170') {
                // HORS fenêtre de l'index : récupéré un par un. mec.days = dates d'ORIGINE (pourri, 2026)
                return res.end(JSON.stringify({
                    ID: 11170, requested_id: 11170,
                    data: {
                        ID: 11170, title: 'Je débute en informatique', content: '<p>Module de 6 sessions</p>',
                        permalink: 'https://atelierduweb.be/formation/je-debute-en-informatique-119-351/',
                        meta: { mec_cost: '0', mec_allday: '0' },
                        mec: { days: '2026-01-05:2026-01-05:09-30-AM:12-30-PM,2026-01-11:2026-01-11:09-30-AM:12-30-PM' },
                        time: { start: '9h30', end: '12h30' },
                        tickets: {}, categories: { '30': { id: 30, name: 'Formations' } },
                        labels: {}, locations: { '24': { id: 24, name: "L'Atelier du web" } }, organizers: {}
                    }
                }));
            }
            return res.end(JSON.stringify({
                ID: Number(id), requested_id: Number(id),
                data: {
                    ID: Number(id), title: `Ancien atelier ${id}`, content: '<p>x</p>',
                    permalink: `https://atelierduweb.be/formation/ancien-${id}/`,
                    meta: { mec_cost: '5', mec_allday: '0' },
                    mec: { days: '2025-03-01:2025-03-01:09-30-AM:12-30-PM' }, // pourri, passé
                    time: { start: '', end: '' }, tickets: {},
                    categories: { '22': { id: 22, name: 'Ateliers' } }, labels: {}, locations: {}, organizers: {}
                }
            }));
        }
        return res.end('{}');
    }
    res.statusCode = 404;
    res.end('{}');
});
await new Promise((r) => mock.listen(PORT, '127.0.0.1', r));

const { chargerFormations, parseFrDates } = await import(new URL('../server/mec.js', import.meta.url));

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`  ✅ ${label}`); } else { console.log(`  ❌ ${label}`, extra !== undefined ? JSON.stringify(extra) : ''); } };

try {
    // ---- Sanity : le parseur met bien l'année courante sur l'extrait sans année (le bug prod) ----
    const annee = new Date().getFullYear();
    const parsees = parseFrDates('Les lundis & mardis 05, 11, 12, 18, 19, 25 janvier');
    verifie(`parseur : extrait sans année -> ${annee}-01-05…25 (passé)`, parsees[0] === `${annee}-01-05` && parsees.length === 6, parsees);

    // ---- 1. SANS clé : canal public seul, 11170 invisible (reproduit le bug prod) ----
    hitsLabels = 0; teteRecue = 'non-appele';
    const sans = await chargerFormations({});
    verifie('sans clé : sourceMec=false', sans.sourceMec === false);
    verifie('sans clé : event 11170 ABSENT (extrait 2026 hors top-20 passés)', !sans.find((e) => String(e.id) === '11170'));
    verifie('sans clé : 21 formations (1 à venir + 20 passées)', sans.length === 21, sans.length);
    const f501s = sans.find((e) => String(e.id) === '501');
    verifie('sans clé : 501 présent, start_date parsée 2027-03-10, 1 date', f501s && f501s.startDate === '2027-03-10' && f501s.dates.length === 1, f501s && f501s.startDate);
    verifie('sans clé : le plugin labels est sollicité (fallback)', hitsLabels >= 1, hitsLabels);
    verifie('sans clé : aucun appel à l\'API MEC', teteRecue === 'non-appele', teteRecue);

    // ---- 2. AVEC clé MEC : liste complète + vraies dates API + filtre APRÈS fusion ----
    hitsLabels = 0; teteRecue = '';
    const avec = await chargerFormations({ cleMec: CLE });
    verifie('avec clé : sourceMec=true', avec.sourceMec === true);
    verifie('avec clé : header « mec-token » envoyé tel quel', teteRecue === CLE, teteRecue);
    const f11170 = avec.find((e) => String(e.id) === '11170');
    verifie('avec clé : event 11170 PRÉSENT (le bug prod est réglé)', Boolean(f11170));
    verifie('avec clé : start_date = 2027-01-05 (vraie occurrence API, pas 2026)', f11170 && f11170.startDate === '2027-01-05', f11170 && f11170.startDate);
    verifie('avec clé : les 6 dates 2027-01-05…25 (next-occurrences, mec.days 2026 ignoré)', f11170 && JSON.stringify(f11170.dates) === JSON.stringify(['2027-01-05', '2027-01-11', '2027-01-12', '2027-01-18', '2027-01-19', '2027-01-25']), f11170 && f11170.dates);
    verifie('avec clé : titre depuis l\'API MEC', f11170 && f11170.title === 'Je débute en informatique' && f11170._mec === true, f11170 && f11170.title);
    verifie('avec clé : 22 formations (2 à venir + 20 passées)', avec.length === 22, avec.length);
    const f501 = avec.find((e) => String(e.id) === '501');
    verifie('avec clé : 501 start_date 2027-03-10, tarif 15, label API', f501 && f501.startDate === '2027-03-10' && String(f501.price) === '15' && (f501.labels || []).includes('Niveau débutant'), f501 && { d: f501.startDate, p: f501.price, l: f501.labels });
    verifie('avec clé : le plugin labels N\'EST PLUS appelé (API MEC prioritaire)', hitsLabels === 0, hitsLabels);

    // ---- 3. Clé révoquée (HTTP 500 invalid_api_token comme le live) : repli silencieux ----
    hitsLabels = 0;
    const repli = await chargerFormations({ cleMec: 'cle-revoquee-0000000000' });
    verifie('clé révoquée : pas d\'exception, sourceMec=false', repli.sourceMec === false);
    verifie('clé révoquée : 11170 absent (retour au parseur), 21 formations', !repli.find((e) => String(e.id) === '11170') && repli.length === 21, repli.length);
    verifie('clé révoquée : fallback plugin labels appelé', hitsLabels >= 1, hitsLabels);

    console.log(`\n🏁 M12 : ${ok}/${tout} tests OK`);
} catch (e) {
    console.log('❌ EXCEPTION', e);
    tout++;
} finally {
    mock.close();
}
process.exit(ok === tout ? 0 : 1);
