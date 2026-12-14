// DÉMO JETABLE (hors npm test) — preuve du PULL avec les vrais exports WXR d atelierduweb.be.
// Les fichiers XML contiennent des données personnelles : NE JAMAIS les committer.
// Lancer : DEMO_WXR_DIR=/chemin/exports node tests/demo-pull-reel.mjs  (DEMO_REPO=branche à tester)
// ============================================================================
// DÉMO JETABLE — preuve du PULL avec les VRAIS points de production :
//   - mock du site atelierduweb.be = port FIDELE du plugin (module-bookings.php)
//     alimenté par les vrais exports WXR (201 mec-books + 71 mec-events)
//   - Gimaweb local (branche testée), AUCUN secret en env, secret posé via
//     l'API Paramètres (comme la carte 🔐)
// Usage : node /tmp/demo-pull-reel.mjs   (DEMO_REPO=/chemin/gimaweb pour choisir la branche)
// ============================================================================
import { spawn } from 'child_process';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';

const GIMAWEB = process.env.DEMO_REPO || '/workspace/github__D0cm4c__Gimaweb';
const UP = process.env.DEMO_WXR_DIR || "/mnt/vibefs/uploads/5ebb4287-78dd-4c5d-a383-a02d20999235";
const F_EVENTS = `${UP}/Rz3NEDGf-l039atelierduweb.WordPress.2026-12-03.xml`;
const F_BOOKS = `${UP}/PcNzkSm9-l039atelierduweb.WordPress.2026-12-03(1).xml`;
const require = createRequire(GIMAWEB + '/package.json');
const Database = require('better-sqlite3');

const SECRET = 'demo-secret-0123456789abcdef';
const WP_PORT = 32960, GW_PORT = 32961;
const WP = `http://127.0.0.1:${WP_PORT}`;
const GW = `http://127.0.0.1:${GW_PORT}`;
const DB = '/tmp/demo-reel.db';
fs.rmSync(DB, { force: true });

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`  ✅ ${label}`); } else { console.log(`  ❌ ${label}`, extra !== undefined ? JSON.stringify(extra) : ''); } };
const titre = (t) => console.log(`\n=== ${t} ===`);
const show = (label, obj) => console.log(`  ${label}: ${JSON.stringify(obj)}`);

// ---------- mini unserialize PHP (Buffer, longueurs en octets) ----------
function phpUnserialize(str) {
  const buf = Buffer.from(str, 'utf8');
  let pos = 0;
  const head = (n) => buf.toString('latin1', pos, Math.min(pos + n, buf.length));
  function parse() {
    const t = String.fromCharCode(buf[pos]);
    if (t === 's') {
      const m = /^s:(\d+):"/.exec(head(24)); const len = +m[1]; pos += m[0].length;
      const s = buf.toString('utf8', pos, pos + len); pos += len + 2; return s;
    }
    if (t === 'i') { const m = /^i:(-?\d+);/.exec(head(24)); pos += m[0].length; return +m[1]; }
    if (t === 'b') { const m = /^b:([01]);/.exec(head(6)); pos += m[0].length; return m[1] === '1'; }
    if (t === 'd') { const m = /^d:([^;]+);/.exec(head(32)); pos += m[0].length; return +m[1]; }
    if (t === 'N') { pos += 2; return null; }
    if (t === 'a') {
      const m = /^a:(\d+):\{/.exec(head(24)); const n = +m[1]; pos += m[0].length;
      const o = {};
      for (let i = 0; i < n; i++) { const k = parse(); o[k] = parse(); }
      pos++; return o;
    }
    throw new Error('php type ' + t + ' @' + pos);
  }
  return parse();
}

// ---------- extraction des vrais exports WXR ----------
const cdata = (s, tag) => { const m = new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`).exec(s); return m ? m[1] : ''; };
const tag = (s, t) => { const m = new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(s); return m ? m[1].trim() : ''; };

function parseWxr(file, postType) {
  const xml = fs.readFileSync(file, 'utf8');
  const items = xml.split(/<item>/).slice(1).map((s) => s.split(/<\/item>/)[0]);
  const out = [];
  for (const it of items) {
    if (cdata(it, 'wp:post_type') !== postType) continue;
    const metas = {};
    const re = /<wp:postmeta>\s*<wp:meta_key><!\[CDATA\[([^\]]*)\]\]><\/wp:meta_key>\s*<wp:meta_value><!\[CDATA\[([\s\S]*?)\]\]><\/wp:meta_value>\s*<\/wp:postmeta>/g;
    let m;
    while ((m = re.exec(it))) metas[m[1]] = m[2];
    out.push({
      id: Number(tag(it, 'wp:post_id')),
      title: cdata(it, 'title'),
      status: cdata(it, 'wp:status'),
      dateGmt: cdata(it, 'wp:post_date_gmt'),
      modifiedGmt: cdata(it, 'wp:post_modified_gmt'),
      metas,
    });
  }
  return out;
}

titre('0. Lecture des VRAIS exports WXR d\'atelierduweb.be');
const events = parseWxr(F_EVENTS, 'mec-events');
const books = parseWxr(F_BOOKS, 'mec-books');
const eventTitle = Object.fromEntries(events.map((e) => [e.id, e.title]));
console.log(`  ${events.length} événements MEC, ${books.length} réservations (mec-books)`);

// item fidèle à adw_mecapi_booking_item() du plugin
const realItems = books.map((b) => {
  let att = {};
  try { att = phpUnserialize(b.metas.mec_attendees || '')?.[0] || {}; } catch { att = {}; }
  const reg = att.reg && typeof att.reg === 'object' ? att.reg : {};
  // le plugin détecte le n° de membre par le libellé contenant « membre » (champ pas encore dans ce formulaire → null)
  const member_no = null;
  return {
    id: b.id,
    event_id: Number(b.metas.mec_event_id || 0),
    event_title: eventTitle[Number(b.metas.mec_event_id || 0)] || '',
    date: b.metas.mec_booking_time || '',
    created: b.dateGmt,
    modified: b.modifiedGmt,
    name: att.name || '',
    email: att.email || '',
    count: Number(b.metas.mec_bookings_count || 1) || 1,
    status: b.status, // post_status WP : publish / pending / trash / ...
    member_no,
    fields: Object.fromEntries(Object.entries(reg).map(([k, v]) => [`champ_${k}`, String(v)])),
    _modified: b.modifiedGmt, // interne mock pour le filtre since
  };
});
const nbTrash = realItems.filter((b) => b.status === 'trash').length;
console.log(`  statuts: publish=${realItems.filter(b => b.status === 'publish').length}, trash=${nbTrash}, autre=${realItems.length - realItems.filter(b => ['publish','trash'].includes(b.status)).length}`);
console.log(`  ex. vrai booking:`, JSON.stringify({ ...realItems[0], fields: undefined, _modified: undefined }));

// ---------- mock WP fidèle au plugin (enveloppe {version,count,items}, X-ADW-Secret) ----------
const normDate = (s) => String(s).replace('T', ' ').replace(/\.\d+Z?$/, '').replace(/Z$/, '').slice(0, 19);
const state = { counts: { ok: 0, sansSecret: 0, mauvais: 0 }, requetes: [] };
const mockWp = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=UTF-8');
  if (req.url.startsWith('/wp-json/adw-mec/v1/inscriptions')) {
    const q = new URL(req.url, WP).searchParams;
    const secret = req.headers['x-adw-secret'] || '';
    state.requetes.push({ since: q.get('since') || '', per_page: q.get('per_page'), page: q.get('page'), secretOk: secret === SECRET });
    if (!secret) { state.counts.sansSecret++; res.statusCode = 401; return res.end(JSON.stringify({ code: 'adw_mecapi_missing_secret', message: 'Secret manquant (header X-ADW-Secret).', data: { status: 401 } })); }
    if (secret !== SECRET) { state.counts.mauvais++; res.statusCode = 401; return res.end(JSON.stringify({ code: 'adw_mecapi_invalid_secret', message: 'Secret invalide.', data: { status: 401 } })); }
    state.counts.ok++;
    let items = [...realItems].sort((a, b) => a.id - b.id);
    const since = q.get('since');
    if (since) {
      const s = normDate(since);
      items = items.filter((b) => normDate(b._modified) >= s || normDate(b.created) >= s); // date_query post_date OR post_modified, inclusive
    }
    const per = Math.min(500, Math.max(1, Number(q.get('per_page')) || 100));
    const page = Math.max(1, Number(q.get('page')) || 1);
    const pageItems = items.slice((page - 1) * per, page * per);
    const clean = pageItems.map(({ _modified, ...rest }) => rest);
    return res.end(JSON.stringify({ version: '0.6.1', count: clean.length, items: clean }));
  }
  res.statusCode = 404; res.end('{}');
});
await new Promise((r) => mockWp.listen(WP_PORT, '127.0.0.1', r));

// ---------- Gimaweb local (aucun secret en env) ----------
const hash = crypto.createHash('sha256').update('chantier', 'utf8').digest('hex');
const env = { ...process.env };
delete env.BOOKINGS_SECRET; delete env.ADW_PULL_SECRET; delete env.NEXTCLOUD_USER; delete env.NEXTCLOUD_PASS;
env.DB_PATH = DB; env.PORT = String(GW_PORT); env.ADMIN_HASH_SHA256 = hash;
env.WP_BASE = `${WP}/wp-json/wp/v2`;
const srv = spawn('node', ['server/serveur.js'], { cwd: GIMAWEB, env, stdio: ['ignore', 'pipe', 'pipe'] });
let errSrv = '';
srv.stderr.on('data', (d) => { errSrv += d; });

const api = async (path, opts = {}) => {
  const r = await fetch(`${GW}${path}`, opts);
  let body = null; try { body = await r.json(); } catch {}
  return { status: r.status, body };
};
const json = (method, body, cookie) => ({ method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body ?? {}) });
const attente = async () => { for (let i = 0; i < 80; i++) { try { const r = await api('/api/sante'); if (r.status === 200) return r.body; } catch {} await new Promise((r) => setTimeout(r, 100)); } throw new Error('Gimaweb injoignable: ' + errSrv); };

try {
  titre('1. Démarrage : mock WP (vrais données) + Gimaweb, aucun secret en env');
  const sante = await attente();
  show('Gimaweb /api/sante', sante);
  const co = await fetch(`${GW}/api/auth/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'chantier' }) });
  const cookie = (co.headers.get('set-cookie') || '').split(';')[0];
  verifie('login admin → cookie', cookie.includes('gimaweb_session='));

  // seed : les vraies formations (event_id MEC) + 8 vrais membres (1ères réservations publish)
  const db = new Database(DB);
  const evIds = [...new Set(realItems.map((b) => b.event_id))];
  const insF = db.prepare('INSERT INTO formations (id, event_id, title, start_date) VALUES (?, ?, ?, ?)');
  for (const eid of evIds) insF.run(`ev-${eid}`, String(eid), eventTitle[eid] || `Événement ${eid}`, '2027-01-01');
  const seed = realItems.filter((b) => b.status === 'publish').slice(0, 8);
  const seeded = [];
  for (const s of seed) {
    const parts = s.name.trim().split(/\s+/);
    const r = await api('/api/membres', json('POST', { first_name: parts.shift() || '', last_name: parts.join(' '), email: s.email }));
    seeded.push({ booking: s.id, member: r.body });
  }
  verifie(`seed : ${evIds.length} vraies formations + ${seeded.filter((s) => s.member.id).length}/8 vrais membres créés`, seeded.filter((s) => s.member.id).length >= 6, seeded.map((s) => s.member.id ? 'ok' : s.member.erreur));
  show('ex. membre seedé', seeded[0]);
  // simule le formulaire LIVE : champ « Numéro de membre (Optionnel) » rempli pour 3 réservations
  // → le plugin envoie member_no au format « ADW-1000 » (champ reg détecté par son libellé « membre »)
  let injectes = 0;
  for (const s of seeded) {
    if (injectes >= 3) break;
    if (!s.member.member_no) continue;
    const it = realItems.find((x) => x.id === s.booking);
    if (it) { it.member_no = `ADW-${s.member.member_no}`; injectes++; }
  }
  console.log(`  🔢 member_no « ADW-xxxx » injecté sur ${injectes} vraies réservations (comme le site live)`);

  titre('2. Gardes : pull sans secret → 503 ; côté site sans header → 401');
  const pull0 = await api('/api/bookings/sync-pull', json('POST', {}, cookie));
  verifie('sync-pull sans secret configuré → 503', pull0.status === 503, pull0.body);
  const direct = await fetch(`${WP}/wp-json/adw-mec/v1/inscriptions?per_page=1`);
  verifie('GET direct du site sans X-ADW-Secret → 401 (endpoint protégé)', direct.status === 401);
  const directBad = await fetch(`${WP}/wp-json/adw-mec/v1/inscriptions?per_page=1`, { headers: { 'X-ADW-Secret': 'faux' } });
  verifie('GET direct avec mauvais secret → 401', directBad.status === 401);

  titre('3. Secret posé via l\'API Paramètres (carte 🔐 + 🎲) — chiffré en base, masqué en GET');
  const putS = await api('/api/parametres/secret-plugin', json('PUT', { secret: SECRET }, cookie));
  verifie('PUT → presente, masqué', putS.status === 200 && putS.body.presente === true && !JSON.stringify(putS.body).includes(SECRET), putS.body);
  const getS = await api('/api/parametres/secret-plugin', { method: 'GET', headers: { Cookie: cookie } });
  verifie('GET → source=settings, masqué', getS.body.source === 'settings' && !JSON.stringify(getS.body).includes(SECRET), getS.body);
  const brut = db.prepare("SELECT value FROM settings WHERE key = 'adw_plugin_secret'").get();
  verifie('en base : chiffré AES-256-GCM (v1:…)', brut && brut.value.startsWith('v1:'), brut && brut.value.slice(0, 12));

  titre('4. PULL #1 : Gimaweb tire les 201 vraies inscriptions du site');
  const pull1 = await api('/api/bookings/sync-pull', json('POST', {}, cookie));
  show('résultat pull #1', pull1.body);
  verifie('pull #1 → 200', pull1.status === 200, pull1.body);
  verifie(`reçus = ${pull1.body.recus} (201 attendus)`, pull1.body.recus === 201, pull1.body.recus);
  verifie(`ajoutés = ${pull1.body.ajoutes}`, pull1.body.ajoutes === 201, pull1.body.ajoutes);
  show('pages demandées au site', state.requetes.filter((r) => r.secretOk).map((r) => ({ since: r.since.slice(0, 19), page: r.page })));

  titre('5. File de validation avec les vrais noms/e-mails + matching calculé');
  const queue = await api('/api/bookings/non-traites');
  verifie(`file = ${queue.body.length} non traités (201 - ${nbTrash} annulés)`, queue.body.length === 201 - nbTrash, queue.body.length);
  for (const b of queue.body.slice(0, 5)) show(`${b.id} « ${b.first_name} ${b.last_name} » <${b.email}> [${b.status}]`, { match: b.match.method, certain: b.match.certain, membre: b.match.member ? `#${b.match.member.member_no} ${b.match.member.first_name} ${b.match.member.last_name}` : (b.match.candidates ? `${b.match.candidates.length} candidat(s)` : null) });
  const nbCertains = queue.body.filter((b) => b.match.certain).length;
  const nbMembreNo = queue.body.filter((b) => b.match.certain && b.match.method === 'member_no').length;
  show('matchs certains (email unique)', nbCertains);
  verifie(`match certain par member_no « ADW-xxxx » : ${nbMembreNo} (champ « Numéro de membre » rempli)`, nbMembreNo >= 3, nbMembreNo);
  const exNo = queue.body.find((b) => b.match.method === 'member_no');
  if (exNo) show('ex. member_no', { booking: exNo.id, membre: `#${exNo.match.member.member_no} ${exNo.match.member.first_name} ${exNo.match.member.last_name}` });

  titre('6. Auto-traitement : les matchs certains s\'inscrivent aux vraies formations');
  const auto = await api('/api/bookings/traitement-automatique', json('POST'));
  show('résultat', { traites: auto.body.traites, echantillon: auto.body.resultats.slice(0, 4) });
  const inscrits = db.prepare('SELECT COUNT(*) n FROM formations_members').get().n;
  verifie(`${auto.body.traites} auto-liés → ${inscrits} inscriptions locales`, auto.body.traites >= 1 && inscrits === auto.body.traites, { traites: auto.body.traites, inscrits });
  const q2 = await api('/api/bookings/non-traites');
  verifie(`reste ${q2.body.length} dans la file (humains)`, q2.body.length === queue.body.length - auto.body.traites, q2.body.length);

  titre('7. Annulation côté site (trash) → pull #2 incrémental → désinscription miroir');
  const cible = seeded.find((s) => (auto.body.resultats || []).some((r) => String(r.booking) === String(s.booking)));
  if (!cible) throw new Error('aucun booking seedé auto-lié — rien à annuler pour le test miroir');
  const b = realItems.find((x) => x.id === cible.booking);
  b.status = 'trash';
  b._modified = new Date(Date.now() + 5000).toISOString();
  const pull2 = await api('/api/bookings/sync-pull', json('POST', {}, cookie));
  show('résultat pull #2', pull2.body);
  verifie('pull #2 → incrémental (seulement les modifiées depuis le dernier pull, ajoutes=0)', pull2.body.recus >= 1 && pull2.body.ajoutes === 0 && pull2.body.misAJour === pull2.body.recus, pull2.body);
  verifie('désinscription miroir = 1', pull2.body.desinscriptions === 1, pull2.body);
  const inscrits2 = db.prepare('SELECT COUNT(*) n FROM formations_members').get().n;
  verifie(`formations_members retombe à ${inscrits2}`, inscrits2 === inscrits - 1, { inscrits, inscrits2 });

  titre('8. Pull #3 sans changement → idempotent (rien de nouveau)');
  const pull3 = await api('/api/bookings/sync-pull', json('POST', {}, cookie));
  show('résultat pull #3', pull3.body);
  verifie('recus>0 mais ajoutes=0, aucun doublon (idempotent)', pull3.body.ajoutes === 0 && pull3.body.misAJour === pull3.body.recus, pull3.body);
  const nbRemote = db.prepare('SELECT COUNT(*) n FROM bookings_remote').get().n;
  verifie(`bookings_remote = ${nbRemote} (toujours 201, aucun doublon)`, nbRemote === 201, nbRemote);

  titre('9. Preuves en base + compteurs côté site + journal notifications');
  const rows = db.prepare('SELECT id, event_id, first_name, last_name, email, status, processed, processed_action FROM bookings_remote ORDER BY id LIMIT 4').all();
  for (const r of rows) show('booking', r);
  const trashRow = db.prepare("SELECT id, first_name, last_name, status, processed_action FROM bookings_remote WHERE UPPER(status) IN ('CANCELED','TRASH') ORDER BY id LIMIT 3").all();
  for (const r of trashRow) show('annulé', r);
  const notifs = db.prepare('SELECT type, message FROM notifications ORDER BY rowid DESC LIMIT 6').all().reverse();
  for (const n of notifs) console.log(`  🔔 [${n.type}] ${n.message}`);
  show('compteurs site (ok / sans secret / mauvais)', state.counts);
  verifie('le site n\'a vu que des appels AVEC secret (hors tests négatifs)', state.counts.ok >= 3 && state.counts.sansSecret === 1 && state.counts.mauvais === 1, state.counts);
  db.close();

  console.log(`\n🏁 RÉSULTAT : ${ok}/${tout} vérifications OK`);
} catch (e) {
  console.error('💥 démo interrompue :', e);
} finally {
  srv.kill('SIGTERM');
  mockWp.close();
  fs.rmSync(DB, { force: true });
  setTimeout(() => process.exit(0), 300);
}
