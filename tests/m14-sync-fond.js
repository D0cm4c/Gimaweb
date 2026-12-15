// Test fonctionnel M14 (v1.6.15) : la page Formations ne bloque plus sur la synchro.
//  1. GET /api/formations répond depuis la BASE immédiatement (header X-Sync-En-Cours=1)
//     et lance la synchro en ARRIÈRE-PLAN si périmée (> 15 min) — au lieu d'attendre le site.
//  2. POST /api/formations/sync (bouton 🔄) reste synchrone et partage la même garde
//     anti-concurrent (une seule synchro à la fois).
//  3. fetchViaApiMec parallélise les appels par événement (pool de 6) : 30 événements avec
//     mock ralenti à 300 ms/appel → ~4 s au lieu de ~18 s en séquentiel ; max conc. ≤ 6.
import { spawn } from 'child_process';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';

const hash = crypto.createHash('sha256').update('chantier', 'utf8').digest('hex');
fs.rmSync('data-tests', { recursive: true, force: true });

const CLE = 'cle-test-mec-1234567890';
const MOCK_PORT = 32997;
const SRV_PORT = 32139;
const N_EVENTS = 30;
const DELAI_MEC = 300;   // ms par appel API MEC (hors index)
const DELAI_WP = 800;     // ms pour la liste wp-json

let enCours = 0, maxConcurrence = 0;
const delai = (ms) => new Promise((r) => setTimeout(r, ms));

// Mock : wp-json public (lent) + API MEC officielle (lent par événement)
const mock = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    res.setHeader('Content-Type', 'application/json');
    if (p.startsWith('/wp-json/mec/v1.0')) {
        enCours++; if (enCours > maxConcurrence) maxConcurrence = enCours;
        try {
            if (req.headers['mec-token'] !== CLE) { res.statusCode = 500; return res.end('{"code":"invalid_api_token"}'); }
            if (p === '/wp-json/mec/v1.0/events') {
                return res.end(JSON.stringify({ events: { '2027-03-10': [{ ID: 1000, date: { start: { date: '2027-03-10', ampm: 'am' } }, data: { ID: 1000, title: 'Atelier 0', permalink: 'https://x/0/', meta: {}, mec: { days: '' }, categories: { '22': { name: 'Ateliers' } }, labels: {}, locations: {}, organizers: {}, time: {} } }] }, pagination: {} }));
            }
            await delai(DELAI_MEC);
            let m = p.match(/^\/wp-json\/mec\/v1\.0\/events\/(\d+)\/next-occurrences$/);
            if (m) return res.end(JSON.stringify({ success: 1, occurrences: [{ start: { date: '2027-03-10', ampm: 'AM', timestamp: 1 }, end: {}, allday: '0', past: 0 }] }));
            m = p.match(/^\/wp-json\/mec\/v1\.0\/events\/(\d+)$/);
            if (m) {
                const id = Number(m[1]);
                return res.end(JSON.stringify({ ID: id, data: { ID: id, title: `Atelier ${id - 1000}`, content: '<p>x</p>', permalink: `https://x/${id}/`, meta: {}, mec: { days: '' }, categories: { '22': { name: 'Ateliers' } }, labels: {}, locations: {}, organizers: {}, time: {} } }));
            }
            return res.end('{}');
        } finally { enCours--; }
    }
    if (p.startsWith('/wp-json/wp/v2/mec_category')) return res.end(JSON.stringify([{ id: 22, name: 'Ateliers' }]));
    if (p.startsWith('/wp-json/wp/v2/mec-events')) {
        await delai(DELAI_WP);
        const items = [];
        for (let i = 0; i < N_EVENTS; i++) items.push({ id: 1000 + i, date: '2027-02-01', link: `https://x/${1000 + i}/`, title: { rendered: `Atelier ${i}` }, excerpt: { rendered: '<p>Dates : Le 10 mars 2027 ⏰ Horaires : de 9h30 à 12h30</p>' }, mec_category: [22] });
        return res.end(JSON.stringify(items));
    }
    res.statusCode = 404; res.end('{}');
});
await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));

// env AVANT l'import de mec.js (constantes de module)
process.env.WP_BASE = `http://127.0.0.1:${MOCK_PORT}/wp-json/wp/v2`;
process.env.MEC_API_BASE = `http://127.0.0.1:${MOCK_PORT}/wp-json/mec/v1.0`;
process.env.ADW_LABELS_URL = `http://127.0.0.1:${MOCK_PORT}/labels-absent`;
process.env.ADW_RSS_URL = `http://127.0.0.1:${MOCK_PORT}/feed`;
const { chargerFormations } = await import('../server/mec.js');

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`  ✅ ${label}`); } else { console.log(`  ❌ ${label}`, extra !== undefined ? JSON.stringify(extra) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
    // ---- 1. chargerFormations avec clé MEC : parallélisé ----
    maxConcurrence = 0;
    let t0 = Date.now();
    const evs = await chargerFormations({ cleMec: CLE });
    const ecoule = Date.now() - t0;
    verifie(`30 événements récupérés via API MEC (sourceMec)`, evs.sourceMec === true && evs.length === N_EVENTS, { src: evs.sourceMec, n: evs.length });
    verifie('toutes les formations ont une date 2027-03-10', evs.every((e) => e.dates.includes('2027-03-10')));
    verifie(`appels MEC parallélisés : max conc. entre 2 et 6 (mesuré ${maxConcurrence})`, maxConcurrence >= 2 && maxConcurrence <= 6, maxConcurrence);
    verifie(`durée totale ${ecoule} ms < 9000 ms (séquentiel aurait fait ~18 s)`, ecoule < 9000, ecoule);

    // ---- 2. API : GET non bloquant + synchro arrière-plan ----
    const srv = spawn('node', ['server/serveur.js'], {
        env: { ...process.env, DB_PATH: 'data-tests/gimaweb-m14.db', PORT: String(SRV_PORT), ADMIN_HASH_SHA256: hash,
            WP_BASE: `http://127.0.0.1:${MOCK_PORT}/wp-json/wp/v2`, ADW_LABELS_URL: `http://127.0.0.1:${MOCK_PORT}/labels-absent`,
            ADW_RSS_URL: `http://127.0.0.1:${MOCK_PORT}/feed`, MEC_API_BASE: `http://127.0.0.1:${MOCK_PORT}/wp-json/mec/v1.0`,
            MEC_API_KEY: CLE },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    const fetchApi = async (path, opts = {}) => {
        const r = await fetch(`http://127.0.0.1:${SRV_PORT}${path}`, opts);
        return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null, syncHeader: r.headers.get('x-sync-en-cours') };
    };
    for (let i = 0; i < 50; i++) { try { await fetchApi('/api/sante'); break; } catch { await sleep(100); } }

    t0 = Date.now();
    let r1 = await fetchApi('/api/formations');
    const tGet = Date.now() - t0;
    verifie('GET /api/formations répond en < 700 ms (mock wp-json ralenti à 800 ms)', tGet < 700, tGet);
    verifie('GET périmé → header X-Sync-En-Cours=1 (synchro lancée en arrière-plan)', r1.syncHeader === '1', r1.syncHeader);
    verifie('GET renvoie bien un tableau depuis la base (0 formation tant que la synchro n\'a pas fini)', Array.isArray(r1.body) && r1.body.length === 0, r1.body && r1.body.length);

    // attendre la fin de la synchro arrière-plan (poll : la liste finit par contenir 30 formations)
    let rows = [];
    for (let i = 0; i < 60; i++) {
        await sleep(300);
        const r = await fetchApi('/api/formations');
        rows = r.body || [];
        if (rows.length === N_EVENTS) break;
    }
    verifie(`synchro arrière-plan terminée : ${rows.length}/${N_EVENTS} formations en base`, rows.length === N_EVENTS, rows.length);
    const r2 = await fetchApi('/api/formations');
    verifie('GET suivant (dans le TTL) : plus de header X-Sync-En-Cours, réponse instantanée depuis la base', r2.syncHeader === null && Array.isArray(r2.body) && r2.body.length === N_EVENTS, r2.syncHeader);

    // ---- 3. POST /api/formations/sync (bouton 🔄) : synchrone, 200, mêmes données ----
    t0 = Date.now();
    const rs = await fetchApi('/api/formations/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const tSync = Date.now() - t0;
    verifie('POST /api/formations/sync → 200 avec total=30', rs.status === 200 && rs.body && rs.body.total === N_EVENTS, rs.body);
    verifie(`POST synchrone mais accéléré (${tSync} ms < 9000 ms)`, tSync < 9000, tSync);

    console.log(`\n🏁 M14 : ${ok}/${tout} tests OK`);
    srv.kill();
} catch (e) {
    console.log('❌ EXCEPTION', e);
    tout++;
} finally {
    mock.close();
    setTimeout(() => process.exit(ok === tout ? 0 : 1), 300);
}
