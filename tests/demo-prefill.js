// ============================================================================
// TEST JETABLE (hors npm test) — prefill du formulaire MEC sur le markup RÉEL.
//   - fixture : tests/fixtures/mec-event-11110-form.html (vrai HTML live, étape 1)
//   - étape 2 « Participants » rendue en AJAX : injectée dans #mec_booking11110
//     (reconstituée d'après le markup MEC standard + les sélecteurs du prefill)
//   - JS extrait du vrai includes/module-prefill.php du plugin
// Lancer : node tests/demo-prefill.js   (ADW_PLUGIN_DIR=/chemin/plugin si besoin)
// ============================================================================
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(ICI, '..', 'package.json'));
const { JSDOM } = require('jsdom');

const PLUGIN_DIR = process.env.ADW_PLUGIN_DIR || '/workspace/github__D0cm4c__plugin-wp-inscription-membre-atelier-du-web';
const FIXTURE = path.join(ICI, 'fixtures', 'mec-event-11110-form.html');

let ok = 0, tout = 0;
const verifie = (label, cond, extra) => { tout++; if (cond) { ok++; console.log(`  ✅ ${label}`); } else { console.log(`  ❌ ${label}`, extra !== undefined ? JSON.stringify(extra) : ''); } };
const titre = (t) => console.log(`\n=== ${t} ===`);

// JS du prefill extrait du vrai fichier PHP du plugin
function extraireJsPrefill(values) {
  const php = fs.readFileSync(path.join(PLUGIN_DIR, 'includes', 'module-prefill.php'), 'utf8');
  const m = /<script>\s*([\s\S]*?)<\/script>/.exec(php);
  if (!m) throw new Error('bloc <script> introuvable dans module-prefill.php');
  return m[1].replace('<?php echo $json; ?>', JSON.stringify(values));
}

// Étape 2 « Participants » (AJAX) — markup MEC standard, ticket 2, avec le champ
// « Numéro de membre (Optionnel) » en data-field-id="26" (comme le site live).
const STEP2_AVEC_IDS = `
<div class="mec-book-form-step-2">
 <div class="mec-book-ticket-container" data-ticket-id="2">
  <ul class="mec-book-reg-fields">
   <li class="mec-book-reg-field mec-book-reg-field-name" data-ticket-id="2"><label>Nom complet</label><input type="text" name="book[tickets][2][name]" id="mec_book_name2"></li>
   <li class="mec-book-reg-field mec-book-reg-field-mec_email mec-reg-mandatory" data-ticket-id="2"><label>E-mail</label><input type="email" name="book[tickets][2][email]" id="mec_book_email2"></li>
   <li class="mec-book-reg-field mec-book-reg-field-date" data-field-id="2" data-ticket-id="2"><label>Date de naissance</label><input type="text" name="book[tickets][2][reg][2]"></li>
   <li class="mec-book-reg-field mec-book-reg-field-text" data-field-id="3" data-ticket-id="2"><label>Rue</label><input type="text" name="book[tickets][2][reg][3]"></li>
   <li class="mec-book-reg-field mec-book-reg-field-text" data-field-id="4" data-ticket-id="2"><label>Code postal</label><input type="text" name="book[tickets][2][reg][4]"></li>
   <li class="mec-book-reg-field mec-book-reg-field-tel" data-field-id="5" data-ticket-id="2"><label>Téléphone</label><input type="tel" name="book[tickets][2][reg][5]"></li>
   <li class="mec-book-reg-field mec-book-reg-field-radio" data-field-id="6" data-ticket-id="2"><label>Genre</label>
     <label><input type="radio" name="book[tickets][2][reg][6]" value="F"> Femme</label>
     <label><input type="radio" name="book[tickets][2][reg][6]" value="M"> Masculin</label>
   </li>
   <li class="mec-book-reg-field mec-book-reg-field-select" data-field-id="7" data-ticket-id="2"><label>Statut professionnel</label>
     <select name="book[tickets][2][reg][7]"><option value="">-- choisir --</option><option value="Actiris">Actiris</option><option value="Pensionné">Pensionné</option><option value="Travailleur.se">Travailleur.se</option></select>
   </li>
   <li class="mec-book-reg-field mec-book-reg-field-text" data-field-id="26" data-ticket-id="2"><label>Numéro de membre (Optionnel)</label><input type="text" name="book[tickets][2][reg][26]"></li>
  </ul>
 </div>
</div>`;

// Variante SANS data-field-id : le libellé seul doit suffire (« membre » dans le label)
const STEP2_SANS_IDS = STEP2_AVEC_IDS.replace(/ data-field-id="\d+"/g, '');

const VALEURS = {
  prenom: 'Jean', nom: 'Dupont', email: 'jean.dupont@test.be', tel: '0499591746',
  membre: 'ADW-1234', adresse: 'rue Klipveld 39', code_postal: '1180',
  date_naissance: '1981-07-23', genre: 'F', statut: 'Actiris', nom_complet: 'Jean Dupont',
};

function makeDom(step2Html) {
  const html = fs.readFileSync(FIXTURE, 'utf8');
  const dom = new JSDOM(html, {
    url: 'https://atelierduweb.be/formation/gerez-vos-mots-de-passe-facilement-327/?method=mec-booking-modal&adw_prenom=Jean&adw_nom=Dupont&adw_email=jean.dupont@test.be&adw_membre=ADW-1234',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  // jsdom ne fait pas de layout : on rend tous les holders « visibles » (comme un vrai navigateur)
  const proto = dom.window.HTMLElement.prototype;
  Object.defineProperty(proto, 'offsetWidth', { get() { return 100; }, configurable: true });
  Object.defineProperty(proto, 'offsetHeight', { get() { return 20; }, configurable: true });
  proto.getClientRects = function () { return [{ width: 100, height: 20 }]; };
  if (step2Html) {
    dom.window.document.querySelector('#mec_booking11110').insertAdjacentHTML('beforeend', step2Html);
  }
  return dom;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (dom, sel) => dom.window.document.querySelector(sel);
const val = (dom, sel) => { const el = q(dom, sel); return el ? el.value : undefined; };

try {
  titre('1. Prefill sur le vrai markup (étape 2 injectée → MutationObserver) avec data-field-id');
  {
    const dom = makeDom(null); // étape 1 seule au départ
    dom.window.eval(extraireJsPrefill(VALEURS)); // lance le prefill (observe + poll)
    await sleep(150);
    // l'étape 2 arrive en AJAX dans #mec_booking11110
    q(dom, '#mec_booking11110').insertAdjacentHTML('beforeend', STEP2_AVEC_IDS);
    await sleep(400); // laisse le MutationObserver / le tick remplir
    verifie('nom complet = « Jean Dupont »', val(dom, 'input[name="book[tickets][2][name]"]') === 'Jean Dupont', val(dom, 'input[name="book[tickets][2][name]"]'));
    verifie('e-mail rempli', val(dom, 'input[name="book[tickets][2][email]"]') === 'jean.dupont@test.be', val(dom, 'input[name="book[tickets][2][email]"]'));
    verifie('n° de membre (champ 26, label « Numéro de membre (Optionnel) ») = ADW-1234', val(dom, 'input[name="book[tickets][2][reg][26]"]') === 'ADW-1234', val(dom, 'input[name="book[tickets][2][reg][26]"]'));
    verifie('date de naissance (champ 2)', val(dom, 'input[name="book[tickets][2][reg][2]"]') === '1981-07-23', val(dom, 'input[name="book[tickets][2][reg][2]"]'));
    verifie('rue (champ 3) + CP (champ 4) + tél (champ 5)', val(dom, 'input[name="book[tickets][2][reg][3]"]') === 'rue Klipveld 39' && val(dom, 'input[name="book[tickets][2][reg][4]"]') === '1180' && val(dom, 'input[name="book[tickets][2][reg][5]"]') === '0499591746', [val(dom, 'input[name="book[tickets][2][reg][3]"]'), val(dom, 'input[name="book[tickets][2][reg][4]"]'), val(dom, 'input[name="book[tickets][2][reg][5]"]')]);
    const radioF = q(dom, 'input[name="book[tickets][2][reg][6]"][value="F"]');
    const radioM = q(dom, 'input[name="book[tickets][2][reg][6]"][value="M"]');
    verifie('genre : radio F cochée, M non', radioF && radioF.checked === true && radioM && radioM.checked === false, { F: radioF?.checked, M: radioM?.checked });
    verifie('statut select = Actiris', val(dom, 'select[name="book[tickets][2][reg][7]"]') === 'Actiris', val(dom, 'select[name="book[tickets][2][reg][7]"]'));
    verifie('décompte de billets book[tickets][2] NON touché (valeur initiale 1)', val(dom, 'input[name="book[tickets][2]"]') === '1', val(dom, 'input[name="book[tickets][2]"]'));
    verifie('champs système non touchés (event_id=11110, step=1, nonce)', val(dom, 'input[name="event_id"]') === '11110' && val(dom, 'input[name="step"]') === '1' && val(dom, 'input[name="_wpnonce"]') === '5cabe27257');
    // idempotence : une nouvelle mutation déclenche fillAll, les champs pleins ne sont pas réécrits
    const avant = val(dom, 'input[name="book[tickets][2][reg][26]"]');
    q(dom, '#mec_booking11110').insertAdjacentHTML('beforeend', '<div class="mec-util-hidden"></div>');
    await sleep(400);
    verifie('idempotent : reg[26] inchangé après re-déclenchement', val(dom, 'input[name="book[tickets][2][reg][26]"]') === avant && avant === 'ADW-1234', val(dom, 'input[name="book[tickets][2][reg][26]"]'));
  }

  titre('2. Sans data-field-id : le libellé « Numéro de membre (Optionnel) » suffit (mot « membre »)');
  {
    const dom = makeDom(STEP2_SANS_IDS);
    dom.window.eval(extraireJsPrefill(VALEURS));
    await sleep(400);
    verifie('reg[26] rempli par le libellé seul = ADW-1234', val(dom, 'input[name="book[tickets][2][reg][26]"]') === 'ADW-1234', val(dom, 'input[name="book[tickets][2][reg][26]"]'));
    verifie('nom + email remplis aussi par sélecteurs structurels', val(dom, 'input[name="book[tickets][2][name]"]') === 'Jean Dupont' && val(dom, 'input[name="book[tickets][2][email]"]') === 'jean.dupont@test.be');
    verifie('CP rempli par libellé « code postal » (champ 4 sans data-field-id)', val(dom, 'input[name="book[tickets][2][reg][4]"]') === '1180', val(dom, 'input[name="book[tickets][2][reg][4]"]'));
  }

  titre('3. adw_membre sans préfixe (« 1234 ») → rempli tel quel (normalisation côté serveur)');
  {
    const dom = makeDom(STEP2_AVEC_IDS);
    dom.window.eval(extraireJsPrefill({ ...VALEURS, membre: '1234', nom_complet: 'Jean Dupont' }));
    await sleep(400);
    verifie('reg[26] = « 1234 »', val(dom, 'input[name="book[tickets][2][reg][26]"]') === '1234', val(dom, 'input[name="book[tickets][2][reg][26]"]'));
  }

  console.log(`\n🏁 PREFILL : ${ok}/${tout} vérifications OK`);
} catch (e) {
  console.error('💥 interrompu :', e);
}
process.exit(ok === tout ? 0 : 1);
