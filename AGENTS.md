# AGENTS.md — Règles et méthodo pour toute session d'assistance (IA/agent) sur Gimaweb

> ⚠️ **Première action obligatoire : lire [`CONTEXT.md`](CONTEXT.md)** (mémoire vivante), puis [`docs/CONCEPTION.md`](docs/CONCEPTION.md) et [`docs/CONTRAT-API.md`](docs/CONTRAT-API.md). Historique détaillé du projet : [`docs/HISTORIQUE.md`](docs/HISTORIQUE.md).
> Ce dépôt est le **produit final serveur** ; la maquette GitHub Pages (`D0cm4c/Gestion-Membres-Inscriptions-de-l-Atelier-du-web`) est la source du contrat (issue app #150).

## Workflow

1. Lire `CONTEXT.md`, `docs/CONCEPTION.md`, `docs/CONTRAT-API.md`.
2. Vérifier `git status`, `git log`, les PRs (`gh pr list`) et les issues ouvertes (ce dépôt + les issues `pour-serveur` du dépôt app).
3. **Les 4 décisions de CONCEPTION.md §5 sont figées (23 nov. 2026)** — rester dans le plan de phases, une fonctionnalité par PR : conception avant code.
4. Livraison : branche `vibe/<slug>`, commits en français préfixés (`feat:`, `fix:`, `docs:`, `perf:`), PR draft puis ready. La fusion est faite par le propriétaire (« go »).
5. `CONTEXT.md` mis à jour dans la même PR que le travail livré (état, leçons ; l'historique détaillé dans `docs/HISTORIQUE.md`).

## Coordination inter-sessions

Plusieurs sessions IA peuvent travailler en parallèle sur ce dépôt :

- Avant toute PR, vérifier `gh pr list` + la `version` de `package.json` sur `main` pour prendre le numéro **libre** suivant.
- Annoncer sa version en commentaire de PR dès l'ouverture.

## Versionnement

- La version vit uniquement dans `package.json` (exposée par `GET /api/sante`) et dans `CHANGELOG.md` — jamais en dur dans le code.
- Sans demander au porteur : incrémenter **uniquement le 3e chiffre** (correctif comme nouveauté). **2e (minor) ou 1er (major) : TOUJOURS demander confirmation AVANT** le bump + la PR.

## Architectures et conventions (figées)

- Node 22 LTS + Express + better-sqlite3 (WAL), schéma dans `server/schema.sql` — une base maquette doit s'ouvrir telle quelle.
- Le frontend ne fait jamais de SQL par le réseau : l'API expose des endpoints métier (contrat CONTRAT-API.md), pas de SQL brut.
- Requêtes toujours paramétrées ; IDs TEXT (uuid) comme dans la maquette.
- Pull deployment : le serveur ne pousse jamais sur GitHub ; aucun secret côté serveur dans le dépôt (`.env` gitignoré).
- Design : la charte `docs/CHARTE-GRAPHIQUE.html` fait foi (exigence du brief app #150).

## Règles de code (figées par les leçons du projet — détail et contexte dans `docs/HISTORIQUE.md`)

### Backend / SQLite / Express

- better-sqlite3 : toujours `.run()`/`.get()`/`.all()` — un `db.prepare()` sans `.run()` ne s'exécute JAMAIS.
- JAMAIS d'index dans `schema.sql` sur une colonne ajoutée par migration — créer l'index dans `serveur.js` APRÈS le `ALTER TABLE` (sinon boot cassé sur base existante).
- SQLite ne relâche pas un `NOT NULL` par ALTER : migration par recréation de table ; vérifier les FK avant tout id sentinelle.
- Restauration de base : supprimer `.db` + `-wal` + `-shm` ensemble (piège WAL : l'ancienne base rejoue sinon par-dessus).
- Toute séquence de plusieurs écritures = `db.transaction(() => { … })()`.
- Express : jamais de corps `"null"` en JSON (parse en 400) — DELETE sans corps ; toute route `async` en `try/catch` + `next(e)` (Express 4 ne transfère pas les rejets au gestionnaire global) + filet `unhandledRejection` journalisé.
- Une garde de taille côté route est inutile si le middleware global coupe avant — tester la volumétrie réelle.
- Sécurité : jamais de `===` sur un secret (`crypto.timingSafeEqual`) ; rate-limit sur `/api/auth/connexion` ; en-têtes de sécurité systématiques ; cookie `Secure` + HSTS uniquement en TLS ; garde session AVANT tout parseur volumineux ; tout montant utilisateur = `Number.isFinite && >= 0` sinon 400 ; le journal d'audit ne trace que poste/horodatage/méthode/route et n'enregistre que les écritures réussies.

### Tests

- Espace étanche obligatoire (`data-tests/`) : une base **par suite**, jamais de `rmSync('data')`.
- Toujours `finally { kill }` le serveur spawné, et `pkill -f 'server/serveur[.]js'` avant chaque relance après un crash (serveurs fantômes ; le pattern `[s]erveur.js` évite que `pkill -f` ne s'auto-matche).
- Tester le RÉSULTAT en base, pas le code HTTP (un 204 n'implique pas un changement).
- Valider la forme des mocks contre les données RÉELLES de la source, et tout flux d'intégration contre un exemple réel de la réponse (pas seulement son propre mock).
- Contrats client à connaître : `payment` = un MOYEN (`bancontact|cash`), `attendance` = un état (`present|canceled`), le planning porte `fid`, les 204 ne renvoient aucun corps (toujours re-lister pour vérifier l'effet).
- Tests de dates relatifs, pas en dur ; `scrollIntoView` guardé sous jsdom (`typeof === 'function'`).
- Après une migration sync→async : grepper tous les sites d'appel sans `.then`.

### Frontend

- Bump du `?v=` d'un script à chaque modification de ce script.
- Parité des tags `<script>` avec la maquette = checklist page par page ; les ids UI restent ceux du HTML maquette (on adapte le JS, pas l'inverse).
- Toute interaction d'une page réécrite est testée **par clic réel**, pas seulement par `node --check` — les fichiers réécrits sont le facteur de risque, pas les copies.
- Aucun champ brut dans un `innerHTML` (échappement systématique) ; WP « rendered » = HTML encodé → `decodeEntites`/`stripHtml` avant stockage ou affichage.
- Dates formatées en local (`isoLocal`) — jamais `toISOString()` (décalage UTC+1).
- Caractères réels UTF-8 dans les fichiers — jamais de séquences surrogate échappées ; vérifier la taille du fichier après chaque edit.
- La mémoire locale de déverrouillage n'est qu'un CACHE — la vérité de la session vit serveur ; vérifier avant toute action gardée.
- Les promesses avalées (`catch → []`) cachent les 400 de contrat : piquer aussi l'endpoint directement avec ce que la page envoie.
- Règle de dates d'abo unique (`aboEndDate` : +1 mois / +1 an exact) — ne plus la dupliquer ailleurs.

### Intégrations externes (WP / MEC / Nextcloud)

- Tout fetch sortant part avec `signal: AbortSignal.timeout(...)`.
- Secrets chiffrés (AES-256-GCM), jamais en clair dans la table `settings`.
- Pagination MEC : un seul GET, ne jamais suivre `has_more_events` (boucle infinie) ; pagination côté Gimaweb = `per_page=100&page=N` + dédoublonnage par `id`.
- `data.mec.days` porte des dates d'origine pourries : ordre de confiance = `next-occurrences` (exact) > `mec.days` filtré futur > dates de l'index.

## Interdits

- Commettre des secrets, des données membres réelles, ou la base `.db`.
- Casser la compatibilité du schéma maquette (une base exportée de la maquette doit marcher).
- Prendre une décision de conception en silence : 2–4 options à l'utilisateur.

## Vérifications par PR

- `node --check` sur les JS ajoutés/modifiés ; `npm test` (régression) et `npm run lint` verts.
- La CI rejoue : syntaxe, démarrage serveur, `/api/sante`, ouverture du schéma sur base vierge.
- **Pré-merge virtuel (npm) — OBLIGATOIRE avant tout merge d'une version** (leçon v1.6.0 → hotfix v1.6.1 : un boot cassé sur base existante n'est vu par aucun test à base neuve) : `npm pack` la branche → installer le tarball dans `/tmp/premerge-<version>/` → booter le serveur packagé contre une **copie de la base de prod** (schéma ancien, `DB_PATH=…`) → vérifier boot + migrations + `GET /api/sante` (bonne version) + smoke des routes touchées, puis `npm test` / `npm run lint` sur la branche. **Jamais de merge si le boot plante sur une base existante.**
