// ============================================================================
// MOULINETTE JETABLE (hors npm test) — scénarios tordus du PULL + matching.
// Mock WP scriptable (modes) + 2 instances Gimaweb (secret settings / secret env)
// alimentées par les vrais exports WXR quand mode='real'.
// Lancer : DEMO_WXR_DIR=/chemin/exports node tests/demo-pull-edge.mjs
// ============================================================================
import { spawn } from 'child_process';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';

const GIMAWEB = process.env.DEMO_REPO || '/workspace/github__D0cm4c__Gimaweb';
const UP = process.env.DEMO_WXR_DIR || '/mnt/vibefs/uploads/5ebb4287-78dd-4c5d-a383-a02d20999235';
const F_EVENTS = `${UP}/Rz3NEDGf-l039atelierduweb.WordPress.2026-12-03.xml`;
const F_BOOKS = `${UP}/PcNzkSm9-l039atelierduweb.WordPress.2026-12-03(1).xml`;
const require = createRequire(GIMAWEB + '/package.json');
const Database = require('better-sqlite3');

const SECRET = 'demo-secret-0123456789abcdef';
const SECRET2 = 'autre-secret-0000000000000001';
const WP_PORT = 32960, GA_PORT = 32961, GB_PORT = 32962;
const WP = `http://127.0.0.1:${WP_PORT}`;
const GA = `http://127.0.0.1:${GA_PORT}`;
const GB = `http://127.0.0.1:${GB_PORT}`;
const DBA = '/tmp/edge-a.db', DBB = '/tmp/edge-b.db';
fs.rmSync(DBA, { force: true }); fs.rmSync(DBB, { force: true });

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`  ✅ ${label}`); } else { console.log(`  ❌ ${label}`, extra !== undefined ? JSON.stringify(extra) : ''); } };
const titre = (t) => console.log(`\n=== ${t} ===`);
const show = (label, obj) => console.log(`  ${label}: ${JSON.stringify(obj)}`);

// ---------- mini unserialize PHP ----------
function phpUnserialize(str) {
  const buf = Buffer.from(str, 'utf8');
  let pos = 0;
  const head = (n) => buf.toString('latin1', pos, Math.min(pos + n, buf.length));
  function parse() {
    const t = String.fromCharCode(buf[pos]);
    if (t === 's') { const m = /^s:(\d+):"/.exec(head(24)); const len = +m[1]; pos += m[0].length; const s = buf.toString('utf8', pos, pos + len); pos += len + 2; return s; }
    if (t === 'i') { const m = /^i:(-?\d+);/.exec(head(24)); pos += m[0].length; return +m[1]; }
    if (t === 'b') { const m = /^b:([01]);/.exec(head(6)); pos += m[0].length; return m[1] === '1'; }
    if (t === 'N') { pos += 2; return null; }
    if (t === 'a') { const m = /^a:(\d+):\{/.exec(head(24)); const n = +m[1]; pos += m[0].length; const o = {}; for (let i = 0; i < n; i++) { const k = parse(); o[k] = parse(); } pos++; return o; }
    throw new Error('php type ' + t);
  }
  return parse();
}
const cdata = (s, tag) => { const m = new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`).exec(s); return m ? m[1] : ''; };
const tag = (s, t) => { const m = new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(s); return m ? m[1].trim() : ''; };
function parseWxr(file, postType) {
  const xml = fs.readFileSync(file, 'utf8');
  const out = [];
  for (const it of xml.split(/<item>/).slice(1).map((s) => s.split(/<\/item>/)[0])) {
    if (cdata(it, 'wp:post_type') !== postType) continue;
    const metas = {};
    const re = /<wp:postmeta>\s*<wp:meta_key><!\[CDATA\[([^\]]*)\]\]><\/wp:meta_key>\s*<wp:meta_value><!\[CDATA\[([\s\S]*?)\]\]><\/wp:meta_value>\s*<\/wp:postmeta>/g;
    let m; while ((m = re.exec(it))) metas[m[1]] = m[2];
    out.push({ id: Number(tag(it, 'wp:post_id')), title: cdata(it, 'title'), status: cdata(it, 'wp:status'), dateGmt: cdata(it, 'wp:post_date_gmt'), modifiedGmt: cdata(it, 'wp:post_modified_gmt'), metas });
  }
  return out;
}
const events = parseWxr(F_EVENTS, 'mec-events');
const books = parseWxr(F_BOOKS, 'mec-books');
const eventTitle = Object.fromEntries(events.map((e) => [e.id, e.title]));
const realItems = books.map((b) => {
  let att = {};
  try { att = phpUnserialize(b.metas.mec_attendees || '')?.[0] || {}; } catch { att = {}; }
  return {
    id: b.id, event_id: Number(b.metas.mec_event_id || 0), event_title: eventTitle[Number(b.metas.mec_event_id || 0)] || '',
    date: b.metas.mec_booking_time || '', created: b.dateGmt, modified: b.modifiedGmt,
    name: att.name || '', email: att.email || '', count: 1, status: b.status, member_no: null, fields: {},
    _modified: b.modifiedGmt,
  };
});
console.log(`vrais exports : ${events.length} events, ${books.length} bookings`);

// ---------- mock WP scriptable ----------
const normDate = (s) => String(s).replace('T', ' ').replace(/\.\d+Z?$/, '').replace(/Z$/, '').slice(0, 19);
const state = { mode: 'real', secret: SECRET, down: false, items: [], honorPage: true, honorSince: true, requests: [] };
const mockWp = http.createServer((req, res) => {
  const u = new URL(req.url, WP);
  if (!u.pathname.startsWith('/wp-json/adw-mec/v1/inscriptions')) { res.statusCode = 404; return res.end('{}'); }
  state.requests.push({ mode: state.mode, page: u.searchParams.get('page'), since: (u.searchParams.get('since') || '').slice(0, 19), secret: req.headers['x-adw-secret'] || '' });
  if (state.down) { req.socket.destroy(); return; }
  if (state.mode === 'err500') { res.statusCode = 500; return res.end('Internal Server Error'); }
  if (state.mode === 'html') { res.setHeader('Content-Type', 'text/html'); return res.end('<html><body>502 Bad Gateway</body></html>'); }
  if (state.mode === 'badSince400') { res.statusCode = 400; return res.end(JSON.stringify({ code: 'adw_mecapi_bad_since' })); }
  const secret = req.headers['x-adw-secret'] || '';
  if (!secret) { res.statusCode = 401; return res.end(JSON.stringify({ code: 'adw_mecapi_missing_secret' })); }
  if (secret !== state.secret) { res.statusCode = 401; return res.end(JSON.stringify({ code: 'adw_mecapi_invalid_secret' })); }
  res.setHeader('Content-Type', 'application/json');
  if (state.mode === 'itemsNull') return res.end(JSON.stringify({ version: '0.6.2', count: 0, items: null }));
  let items, envelope = true, honorPage = state.honorPage, honorSince = true;
  if (state.mode === 'real') items = realItems.slice().sort((a, b) => a.id - b.id);
  else if (state.mode === 'noPage') { items = realItems.slice().sort((a, b) => a.id - b.id); honorSince = false; honorPage = false; }
  else if (state.mode === 'raw') { items = state.items; envelope = false; honorSince = false; }
  else { items = state.items; honorSince = false; } // custom
  const since = u.searchParams.get('since');
  if (honorSince && state.honorSince && since) { const s = normDate(since); items = items.filter((b) => normDate(b._modified) >= s || normDate(b.created) >= s); }
  const per = Math.min(500, Math.max(1, Number(u.searchParams.get('per_page')) || 100));
  const page = honorPage ? Math.max(1, Number(u.searchParams.get('page')) || 1) : 1;
  const paged = honorPage ? items.slice((page - 1) * per, page * per) : items.slice(0, per);
  const clean = paged.map(({ _modified, ...rest }) => rest);
  res.end(envelope ? JSON.stringify({ version: '0.6.2', count: clean.length, items: clean }) : JSON.stringify(clean));
});
await new Promise((r) => mockWp.listen(WP_PORT, '127.0.0.1', r));

// ---------- 2 instances Gimaweb ----------
const hash = crypto.createHash('sha256').update('chantier', 'utf8').digest('hex');
function bootGw(port, dbPath, extraEnv) {
  const env = { ...process.env };
  delete env.BOOKINGS_SECRET; delete env.ADW_PULL_SECRET;
  Object.assign(env, { DB_PATH: dbPath, PORT: String(port), ADMIN_HASH_SHA256: hash, WP_BASE: `${WP}/wp-json/wp/v2` }, extraEnv);
  const srv = spawn('node', ['server/serveur.js'], { cwd: GIMAWEB, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; srv.stderr.on('data', (d) => { err += d; });
  return { srv, err };
}
const gwA = bootGw(GA_PORT, DBA, {});                       // secret via Paramètres (settings)
const gwB = bootGw(GB_PORT, DBB, { ADW_PULL_SECRET: SECRET, BOOKINGS_SECRET: SECRET }); // secret via .env
const api = async (base, path, opts = {}) => { const r = await fetch(`${base}${path}`, opts); let body = null; try { body = await r.json(); } catch {} return { status: r.status, body }; };
const json = (method, body, cookie) => ({ method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body ?? {}) });
const attente = async (base, err) => { for (let i = 0; i < 80; i++) { try { const r = await api(base, '/api/sante'); if (r.status === 200) return r.body; } catch {} await new Promise((r) => setTimeout(r, 100)); } throw new Error('injoignable: ' + err); };
const login = async (base) => { const r = await fetch(`${base}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };

const srvs = [gwA.srv, gwB.srv];
try {
  titre('0. Boot : mock WP + Gimaweb A (secret settings) + Gimaweb B (secret .env)');
  show('A', await attente(GA, gwA.err));
  show('B', await attente(GB, gwB.err));
  const cookieA = await login(GA);
  const cookieB = await login(GB);
  verifie('logins A et B', cookieA.includes('gimaweb_session=') && cookieB.includes('gimaweb_session='));

  // seed A : 3 membres (#1000-1002) + formations 301/302
  const dbA = new Database(DBA);
  await api(GA, '/api/membres', json('POST', { first_name: 'Jean', last_name: 'Dupont', email: 'jean.dupont@test.be' }));
  await api(GA, '/api/membres', json('POST', { first_name: 'Paul', last_name: 'Lambert', email: 'paul@test.be' }));
  await api(GA, '/api/membres', json('POST', { first_name: 'Maurice', last_name: 'Carlier', email: 'maurice@test.be' }));
  dbA.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f301','301','Form 301','2027-01-01')").run();
  dbA.prepare("INSERT INTO formations (id, event_id, title, start_date) VALUES ('f302','302','Form 302','2027-01-02')").run();
  const memA = dbA.prepare('SELECT member_no, email FROM members ORDER BY member_no').all();
  show('membres A', memA);
  verifie('seed A : 3 membres #1000-1002 + formations 301/302', memA.length === 3 && memA[0].member_no === 1000);

  titre('1. Gardes secret/session (instance A, aucun secret posé)');
  verifie('pull sans session → 401', (await api(GA, '/api/bookings/sync-pull', json('POST'))).status === 401);
  const p0 = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  verifie('pull sans secret configuré → 503', p0.status === 503, p0.body);
  verifie('GET secret-plugin sans session → 401', (await api(GA, '/api/parametres/secret-plugin')).status === 401);
  verifie('PUT secret trop court (« abc ») → 400', (await api(GA, '/api/parametres/secret-plugin', json('PUT', { secret: 'abc' }, cookieA))).status === 400);
  const putVide = await api(GA, '/api/parametres/secret-plugin', json('PUT', { secret: '' }, cookieA));
  verifie('PUT secret vide → effacement (presente:false)', putVide.status === 200 && putVide.body.presente === false, putVide.body);
  const putS = await api(GA, '/api/parametres/secret-plugin', json('PUT', { secret: SECRET }, cookieA));
  verifie('PUT SECRET → masqué', putS.status === 200 && !JSON.stringify(putS.body).includes(SECRET), putS.body);
  const getS = await api(GA, '/api/parametres/secret-plugin', { headers: { Cookie: cookieA } });
  verifie('GET → source settings, masqué', getS.body.source === 'settings' && !JSON.stringify(getS.body).includes(SECRET), getS.body);

  titre('2. Erreurs transport côté site (instance A)');
  state.mode = 'err500';
  verifie('site → HTTP 500 : pull → 502', (await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA))).status === 502);
  state.mode = 'html';
  verifie('site → HTML (pas JSON) : pull → 502 (pas de crash)', (await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA))).status === 502);
  state.mode = 'badSince400';
  verifie('site → HTTP 400 (since invalide) : pull → 502', (await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA))).status === 502);
  state.mode = 'itemsNull';
  const pNull = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  verifie('enveloppe items:null → 200 recus 0 (pas de crash)', pNull.status === 200 && pNull.body.recus === 0, pNull.body);
  state.down = true;
  verifie('site DOWN (connexion coupée) : pull → 502', (await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA))).status === 502);
  state.down = false;

  titre('3. Rétro-compat : le mock renvoie un TABLEAU BRUT (vieux contrat push)');
  state.mode = 'raw';
  state.items = [{ id: 'r1', event_id: '301', first_name: 'Jean', last_name: 'Dupont', email: 'jean.dupont@test.be', booked_at: '2026-11-20 10:00:00', status: 'CONFIRMED', member_no: 1000 }];
  const pRaw = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  verifie('tableau brut accepté → recus 1, ajoutes 1', pRaw.status === 200 && pRaw.body.recus === 1 && pRaw.body.ajoutes === 1, pRaw.body);
  const qRaw = await api(GA, '/api/bookings/non-traites');
  verifie('r1 en file avec first_name/last_name du format brut', (qRaw.body || []).some((b) => b.id === 'r1' && b.first_name === 'Jean' && b.status === 'CONFIRMED'), qRaw.body);

  titre('4. Vrais exports, pagination réelle (201 items → 3 pages)');
  state.mode = 'real'; state.honorPage = true; state.honorSince = false; // l'export contient des posts datés 2027 > horloge sandbox : on teste la pagination, pas le filtre since
  state.requests = [];
  const pReal = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  state.honorSince = true;
  verifie('pull réel → recus 201, ajoutes 201 (r1 déjà connu n\'est pas re-ajouté)', pReal.body.recus === 201 && pReal.body.ajoutes === 201, pReal.body);
  show('pages demandées', state.requests.filter((r) => r.secret === SECRET).map((r) => r.page));
  verifie('pages = 1,2,3', JSON.stringify(state.requests.filter((r) => r.secret === SECRET).map((r) => r.page)) === JSON.stringify(['1', '2', '3']));

  titre('5. Vieux plugin sans page : la boucle ne duplique pas (garde vus)');
  state.mode = 'noPage';
  state.requests = [];
  const pNp = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  verifie('noPage → recus 100 (1 seule page utile), ajoutes 0, misAJour 100', pNp.body.recus === 100 && pNp.body.ajoutes === 0 && pNp.body.misAJour === 100, pNp.body);
  verifie('2 pages demandées puis stop (pas de boucle 20x)', state.requests.length === 2, state.requests.map((r) => r.page));

  titre('6. Données sales (mode custom) : member_no formats, statuts, ids, event inconnu');
  state.mode = 'custom';
  state.items = [
    { id: 'e1', event_id: '301', name: 'Jean Dupont', email: 'JEAN.DUPONT@TEST.BE', status: 'publish', member_no: 'ADW-1000' },
    { id: 'e2', event_id: '301', name: 'Paul Lambert', email: 'paul@test.be', status: 'publish', member_no: ' 1001 ' },
    { id: 'e3', event_id: '301', name: 'Maurice Carlier', email: 'x@x.be', status: 'pending', member_no: 'ADW 1002' },
    { id: 'e4', event_id: '301', name: 'Paul', email: 'paul@test.be', status: 'publish', member_no: '12' },           // trop court → rejeté → email
    { id: 'e5', event_id: '301', name: 'Maurice', email: 'maurice@test.be', status: 'publish', member_no: "Rue de l'ourthe, 8" }, // adresse → rejeté → email
    { id: 'e6', event_id: '301', name: 'Jean', email: 'jean.dupont@test.be', status: 'publish', member_no: 'ADW-9999' }, // inconnu → email
    { id: 'e7', event_id: '301', name: '', email: '', status: 'publish', member_no: null },                          // rien → file, match none
    { id: 'e8', event_id: '301', name: 'Depuydt', email: 'padepuy@belgacom.net', status: 'publish' },                 // 1 seul mot
    { id: 'e9', event_id: '999999', name: 'Jean Dupont', email: 'jean.dupont@test.be', status: 'publish' },           // event inconnu
    { id: 'e10', event_id: '301', name: 'Jean Dupont', email: 'jean.dupont@test.be', status: 'trash' },                // annulé non traité
    { id: 'e11', event_id: '301', name: 'Paul Lambert', email: 'paul@test.be', status: 'weird', member_no: 'ADW-1001' }, // statut inconnu
    { id: 'e12', event_id: '301', name: 'Jean Dupont', email: 'jean.dupont@test.be', status: '', member_no: '1000' },  // status vide → CONFIRMED
    { event_id: '301', name: 'Sans Id', email: 'sansid@test.be', status: 'publish' },                                 // id manquant → ignoré
    { id: 'e1', event_id: '301', name: 'Jean Dupont', email: 'jean.dupont@test.be', status: 'publish', member_no: 'ADW-1000' }, // doublon dans la même réponse
  ];
  const pC = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  verifie('custom → recus 12 (doublon e1 dédoublonné, id manquant ignoré), ajoutes 12', pC.body.recus === 12 && pC.body.ajoutes === 12, pC.body);
  const q1 = await api(GA, '/api/bookings/non-traites');
  const get = (id) => (q1.body || []).find((b) => b.id === id);
  verifie('e1 → member_no « ADW-1000 » certain (prioritaire sur email MAJUSCULES)', get('e1')?.match?.method === 'member_no' && get('e1').match.certain, get('e1')?.match);
  verifie('e2 → member_no «  1001  » certain', get('e2')?.match?.method === 'member_no', get('e2')?.match);
  verifie('e3 → member_no « ADW 1002 » certain + status pending→PENDING', get('e3')?.match?.method === 'member_no' && get('e3').status === 'PENDING', { m: get('e3')?.match, s: get('e3')?.status });
  verifie('e4 member_no « 12 » rejeté → match email', get('e4')?.match?.method === 'email', get('e4')?.match);
  verifie('e5 member_no adresse rejeté → match email', get('e5')?.match?.method === 'email', get('e5')?.match);
  verifie('e6 member_no ADW-9999 inconnu → repli email', get('e6')?.match?.method === 'email', get('e6')?.match);
  verifie('e7 (vide) → en file, match none', get('e7')?.match?.method === 'none', get('e7')?.match);
  verifie('e8 (1 mot) → first_name « Depuydt », last_name vide', get('e8')?.first_name === 'Depuydt' && get('e8')?.last_name === '', get('e8'));
  verifie('e10 trash non traité → ignoré par le miroir, PAS en file', !get('e10'), 'e10 présent!');
  verifie('e11 statut « weird » → en file, PAS traité comme annulé', get('e11') && get('e11').status === 'WEIRD', get('e11'));
  verifie('e12 status vide → CONFIRMED', get('e12')?.status === 'CONFIRMED', get('e12')?.status);

  const auto = await api(GA, '/api/bookings/traitement-automatique', json('POST'));
  show('auto', { traites: auto.body.traites, res: auto.body.resultats });
  // e1,e2,e3,e11,e12 (member_no) + e4,e5,e6,r1 (email) = 9 auto_linked ; e9 = ignored « formation inconnue »
  verifie('auto → 10 traités (9 auto_linked + e9 ignoré « formation inconnue »)', auto.body.traites === 10 && auto.body.resultats.filter((r) => r.action === 'auto_linked').length === 9 && auto.body.resultats.some((r) => r.booking === 'e9' && r.action === 'ignored'), auto.body.resultats);
  const fm = dbA.prepare("SELECT COUNT(*) n FROM formations_members WHERE formation_id='f301'").get().n;
  verifie('formations_members f301 = 3 (Jean/Paul/Maurice, AUCUN doublon malgré e1+e6+e12)', fm === 3, fm);
  const notif999 = dbA.prepare("SELECT COUNT(*) n FROM notifications WHERE message LIKE '%formation inconnue%' AND message LIKE '%999999%'").get().n;
  verifie('notif ⚠️ « formation inconnue (n° 999999) » pour e9', notif999 === 1, notif999);
  const q2 = await api(GA, '/api/bookings/non-traites');
  const q2e = (q2.body || []).filter((b) => /^e\d/.test(b.id)).map((b) => b.id).sort();
  verifie('reste en file (ids e*) : e7, e8 seulement (e10 annulé ignoré, e11 auto-lié)', JSON.stringify(q2e) === JSON.stringify(['e7', 'e8']), q2e);

  titre('7. Miroir : e1 passe en trash côté site → désinscription auto');
  const e1 = state.items.find((i) => i.id === 'e1');
  e1.status = 'trash';
  const pM = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  verifie('pull → desinscriptions 1', pM.body.desinscriptions === 1, pM.body);
  const fm2 = dbA.prepare("SELECT COUNT(*) n FROM formations_members WHERE formation_id='f301'").get().n;
  verifie('formations_members f301 → 2 (Jean désinscrit)', fm2 === 2, fm2);
  const notifUnlink = dbA.prepare("SELECT COUNT(*) n FROM notifications WHERE type='auto_unlink'").get().n;
  verifie('notif 🔴 auto_unlink', notifUnlink >= 1, notifUnlink);
  const e1row = dbA.prepare("SELECT status, processed_action FROM bookings_remote WHERE id='e1'").get();
  // le miroir reset le booking traité (processed=0) ; il est re-marqu « ignored » au pull suivant
  verifie('e1 en base : CANCELED, reset (processed_action null → ignored au pull suivant)', e1row.status === 'CANCELED' && (e1row.processed_action === null || e1row.processed_action === 'ignored'), e1row);

  titre('8. Instance B : secret en .env prioritaire sur settings');
  const getB = await api(GB, '/api/parametres/secret-plugin', { headers: { Cookie: cookieB } });
  verifie('GET B → source « env »', getB.body.source === 'env' && !JSON.stringify(getB.body).includes(SECRET), getB.body);
  await api(GB, '/api/parametres/secret-plugin', json('PUT', { secret: 'secret-settings-bidon' }, cookieB));
  const getB2 = await api(GB, '/api/parametres/secret-plugin', { headers: { Cookie: cookieB } });
  verifie('PUT settings sur B → source reste « env » (.env prioritaire)', getB2.body.source === 'env', getB2.body);
  state.mode = 'real';
  const pB = await api(GB, '/api/bookings/sync-pull', json('POST', {}, cookieB));
  verifie('pull B avec ADW_PULL_SECRET (.env) → 200 recus 201', pB.status === 200 && pB.body.recus === 201, pB.body);

  titre('9. Push entrant (même réseau) : Bearer du secret env');
  const up0 = await api(GB, '/api/bookings/upsert', json('POST', [{ id: 'u1', event_id: '301', first_name: 'Up', last_name: 'Sert', email: 'up@test.be', status: 'confirmed' }]));
  verifie('upsert sans Bearer → 401', up0.status === 401);
  const upBad = await api(GB, '/api/bookings/upsert', { ...json('POST', [{ id: 'u1' }]), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer faux' } });
  verifie('upsert mauvais Bearer → 401', upBad.status === 401);
  const upOk = await api(GB, '/api/bookings/upsert', { ...json('POST', [{ id: 'u1', event_id: '301', first_name: 'Up', last_name: 'Sert', email: 'up@test.be', status: 'confirmed' }]), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` } });
  verifie('upsert bon Bearer → 200 ajoutes 1', upOk.status === 200 && upOk.body.ajoutes === 1, upOk.body);

  titre('10. Rotation du secret côté site → 502, puis re-sync OK');
  state.secret = SECRET2;
  verifie('pull A avec ancien secret → 502 (401 du site)', (await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA))).status === 502);
  await api(GA, '/api/parametres/secret-plugin', json('PUT', { secret: SECRET2 }, cookieA));
  state.mode = 'custom'; state.items = [];
  const pRot = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  verifie('pull A avec nouveau secret → 200', pRot.status === 200, pRot.body);
  state.secret = SECRET;

  titre('11. Pagination 250 items générés → 3 pages (100/100/50)');
  await api(GA, '/api/parametres/secret-plugin', json('PUT', { secret: SECRET }, cookieA)); // retour au secret du mock
  state.mode = 'custom';
  state.items = Array.from({ length: 250 }, (_, i) => ({ id: `g${i + 1}`, event_id: '302', name: `Gen ${i + 1}`, email: `g${i + 1}@test.be`, status: 'publish' }));
  state.requests = [];
  const p250 = await api(GA, '/api/bookings/sync-pull', json('POST', {}, cookieA));
  verifie('pull 250 → recus 250, ajoutes 250', p250.body.recus === 250 && p250.body.ajoutes === 250, p250.body);
  verifie('pages demandées = 1,2,3', JSON.stringify(state.requests.map((r) => r.page)) === JSON.stringify(['1', '2', '3']), state.requests.map((r) => r.page));

  dbA.close();
  const dbB = new Database(DBB);
  const nbB = dbB.prepare('SELECT COUNT(*) n FROM bookings_remote').get().n;
  verifie(`instance B : ${nbB} bookings_remote (201 pull + 1 upsert)`, nbB === 202, nbB);
  dbB.close();

  console.log(`\n🏁 MOULINETTE : ${ok}/${tout} vérifications OK`);
} catch (e) {
  console.error('💥 interrompue :', e);
} finally {
  for (const s of srvs) s.kill('SIGTERM');
  mockWp.close();
  fs.rmSync(DBA, { force: true }); fs.rmSync(DBB, { force: true });
  setTimeout(() => process.exit(0), 300);
}
