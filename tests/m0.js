// Test fonctionnel M0 (loopback unique) : démarrage réel du serveur + vérifications
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';

const hash = crypto.createHash('sha256').update('chantier', 'utf8').digest('hex');

// base neuve pour un test reproductible
fs.rmSync('data-tests', { recursive: true, force: true });

const srv = spawn('node', ['server/serveur.js'], {
    env: { ...process.env, DB_PATH: 'data-tests/gimaweb-m0.db', PORT: '32123', ADMIN_HASH_SHA256: hash },
    stdio: ['ignore', 'pipe', 'pipe']
});
let erreurs = '';
srv.stderr.on('data', (d) => { erreurs += d; });

const fetchApi = async (path, opts) => {
    const r = await fetch(`http://127.0.0.1:32123${path}`, opts);
    let cookies = r.headers.get('set-cookie') || '';
    return { status: r.status, body: await r.json(), cookies };
};

const attente = async () => {
    for (let i = 0; i < 50; i++) {
        try { return await fetchApi('/api/sante'); } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    throw new Error('serveur injoignable');
};

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`✅ ${label}`); } else { console.log(`❌ ${label}`, extra ?? ''); } };

try {
    const sante = await attente();
    verifie('GET /api/sante → 200 ok', sante.status === 200 && sante.body.status === 'ok', sante.body);
    verifie('salles seedées (3)', sante.body.salles === 3, sante.body.salles);

    const mauvaise = await fetchApi('/api/auth/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'faux' }) });
    verifie('mauvais mot de passe → 401', mauvaise.status === 401);

    const bonne = await fetchApi('/api/auth/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
    verifie('bon mot de passe → 200 + cookie', bonne.status === 200 && /gimaweb_session=/.test(bonne.cookies), bonne.cookies);

    const cookie = bonne.cookies.split(';')[0];
    const deco = await fetchApi('/api/auth/deconnexion', { method: 'POST', headers: { Cookie: cookie } });
    verifie('déconnexion → 200 + cookie effacé', deco.status === 200 && /Max-Age=0/.test(deco.cookies));

    const nonLivree = await fetchApi('/api/quelquechose');
    verifie('endpoint non livré → 501', nonLivree.status === 501);

    // audit nov. 2026 (v1.5.25) : manifest.json existe (référencé par 13 pages, 404 avant)
    const manifest = await fetch('http://127.0.0.1:32123/manifest.json');
    const manifestBody = await manifest.json();
    verifie('GET /manifest.json → 200 JSON avec icônes', manifest.status === 200 && manifest.headers.get('content-type').includes('json') && Array.isArray(manifestBody.icons) && manifestBody.icons.length >= 2, { status: manifest.status, icons: manifestBody.icons && manifestBody.icons.length });

    // audit nov. 2026 (v1.5.23) : en-têtes de sécurité sur toutes les réponses
    const brute = await fetch('http://127.0.0.1:32123/api/sante');
    const h = brute.headers;
    verifie('en-têtes sécu : nosniff + X-Frame-Options + Referrer-Policy + CSP', h.get('x-content-type-options') === 'nosniff' && h.get('x-frame-options') === 'SAMEORIGIN' && Boolean(h.get('referrer-policy')) && (h.get('content-security-policy') || '').includes("default-src 'self'"), Object.fromEntries(h.entries()));
    verifie('pas de HSTS en HTTP (TLS inactif ici)', h.get('strict-transport-security') === null, h.get('strict-transport-security'));
    verifie('cookie de session SANS Secure en HTTP', /gimaweb_session=/.test(bonne.cookies) && !/Secure/.test(bonne.cookies), bonne.cookies);

    // audit nov. 2026 (v1.5.24) : journal d'audit RGPD — garde admin + trace des écritures
    const auditSans = await fetch('http://127.0.0.1:32123/api/audit');
    verifie('GET /api/audit sans session → 401', auditSans.status === 401, auditSans.status);
    const relog = await fetchApi('/api/auth/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
    verifie('re-connexion → 200 (pour lire le journal)', relog.status === 200, relog.status);
    const audit = await fetch('http://127.0.0.1:32123/api/audit', { headers: { Cookie: relog.cookies.split(';')[0] } });
    const auditBody = await audit.json();
    verifie('GET /api/audit avec session → 200 + POST /api/auth/connexion tracé (poste 127.0.0.1)', audit.status === 200 && Array.isArray(auditBody) && auditBody.some((l) => l.methode === 'POST' && l.route === '/api/auth/connexion' && String(l.poste).includes('127.0.0.1')), auditBody && auditBody[0]);

    // audit nov. 2026 (v1.5.23) : rate-limit 5 échecs / 5 min par IP sur /connexion
    let dernier = null;
    for (let i = 0; i < 6; i++) {
        dernier = await fetch('http://127.0.0.1:32123/api/auth/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'faux' }) });
    }
    verifie('6e échec de connexion → 429 (rate-limit)', dernier.status === 429, dernier.status);

    // audit nov. 2026 (v1.5.20) : gestionnaire d'erreurs global + liste blanche gender
    const membre = await fetchApi('/api/membres', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ first_name: 'Test', last_name: 'Audit' }) });
    verifie('création membre → 201', membre.status === 201, membre.body);

    const genre = await fetchApi('/api/membres', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ first_name: 'X', last_name: 'Y', gender: '<script>alert(1)</script>' }) });
    verifie('gender hors liste blanche F|M|X → 400', genre.status === 400, genre.body);

    const rMalforme = await fetch('http://127.0.0.1:32123/api/membres', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
    const tMalforme = await rMalforme.text();
    verifie('JSON malformé → 400 JSON sans stack ni chemin', rMalforme.status === 400 && !/at\s+\S+\s+\([^)]+:\d+:\d+\)/.test(tMalforme) && !tMalforme.includes('server/'), tMalforme.slice(0, 120));

    const r500 = await fetch('http://127.0.0.1:32123/api/visites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ member_id: { a: 1 } }) });
    const t500 = await r500.text();
    verifie('binding invalide → 500 JSON sans stack ni chemin', r500.status === 500 && t500.includes('erreur') && !/at\s+\S+\s+\([^)]+:\d+:\d+\)/.test(t500) && !t500.includes('server/'), t500.slice(0, 120));
} catch (e) {
    console.log('❌ échec du test :', e.message);
}
if (erreurs) console.log('stderr serveur :', erreurs);
srv.kill();

await new Promise(r => setTimeout(r, 300));
const Database = (await import('better-sqlite3')).default;
const db = new Database('data-tests/gimaweb-m0.db');
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name);
verifie('21 tables créées (v1.6.0 : + calendar_events)', tables.length === 21 && tables.includes('settings') && tables.includes('locations') && tables.includes('location_dates') && tables.includes('audit_log') && tables.includes('calendar_events'), tables.join(','));
const salles = db.prepare('SELECT name, capacity FROM rooms ORDER BY sort_order').all();
verifie('salles 15/8/25', salles.map(s => s.capacity).join(',') === '15,8,25', JSON.stringify(salles));

// HOTFIX v1.6.0 : une base ANTÉRIEURE (locations sans calendar_uid) doit démarrer quand même.
// L'index unique idx_locations_calendar_uid est créé APRÈS la migration ALTER dans serveur.js,
// jamais dans schema.sql (sinon « no such column: calendar_uid » au boot sur base existante).
{
    const dbA = new Database('data-tests/gimaweb-m0-ancienne.db');
    dbA.exec(`CREATE TABLE locations (id TEXT PRIMARY KEY, titre TEXT NOT NULL, room_id TEXT, animateur TEXT, contact TEXT, notes TEXT, created_at TEXT);
              CREATE TABLE location_dates (id TEXT PRIMARY KEY, location_id TEXT NOT NULL, date TEXT NOT NULL, slot TEXT NOT NULL, UNIQUE(location_id, date, slot));`);
    dbA.close();
    const srv2 = spawn('node', ['server/serveur.js'], {
        env: { ...process.env, DB_PATH: 'data-tests/gimaweb-m0-ancienne.db', PORT: '32124', ADMIN_HASH_SHA256: hash },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let bootOk = false;
    for (let i = 0; i < 50; i++) {
        try { const r = await fetch('http://127.0.0.1:32124/api/sante'); if (r.ok) { bootOk = true; break; } } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    verifie('base ancienne (sans calendar_uid) → boot OK (hotfix v1.6.0)', bootOk);
    srv2.kill();
    await new Promise(r => setTimeout(r, 400));
    const db2 = new Database('data-tests/gimaweb-m0-ancienne.db');
    const cols = db2.prepare("SELECT name FROM pragma_table_info('locations')").all().map(r => r.name);
    const idx = db2.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_locations_calendar_uid'").all();
    const tables2 = db2.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
    verifie('migration v1.6.0 au boot : colonne calendar_uid + index unique + calendar_events', cols.includes('calendar_uid') && idx.length === 1 && tables2.includes('calendar_events'), cols.join(',') + ' | idx=' + idx.length);
    db2.close();
}

console.log(`\n${ok}/${tout} vérifications réussies`);
process.exit(ok === tout ? 0 : 1);
