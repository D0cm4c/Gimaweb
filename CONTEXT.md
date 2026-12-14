# CONTEXT.md — Mémoire vivante du projet Gimaweb (à lire en priorité)

> Mémoire entre sessions IA sur ce dépôt. **À lire en premier**, **à mettre à jour dans chaque PR** qui change l'état, une décision, ou une leçon. Ne jamais réécrire de zéro.
> Les **règles et la méthodo de session** vivent dans [`AGENTS.md`](AGENTS.md) — ne pas les dupliquer ici. L'**historique détaillé** (PR par PR, leçons et incidents au fil de l'eau) est dans [`docs/HISTORIQUE.md`](docs/HISTORIQUE.md).

## 🎯 Objectif

**Gimaweb = le produit final** de la gestion membres/formations/inscriptions de l'Atelier du web : un serveur HTTP en réseau local (Ubuntu Server sur portable) avec **UNE seule base SQLite**, servi aux postes de l'asbl. GitHub Pages (le dépôt maquette `D0cm4c/Gestion-Membres-Inscriptions-de-l-Atelier-du-web`) reste le labo.

## 📜 Le brief fondateur

**Issue app #150 « Transmission maquette → app-serveur »** — le contrat de branchement est l'interface `ADWDatabase` (db.js maquette) : 5 primitives + 62 méthodes métier à devenir endpoints. Schéma 16 tables consolidé dans `server/schema.sql`, contrat complet dans `docs/CONTRAT-API.md`. **Acquitté le 23 nov. 2026** (commentaire « girafe-hélicoptère » + issue miroir dans ce dépôt).

## 🗝️ Décisions figées

- Stack : Node 22 LTS + Express + better-sqlite3 (WAL). Schéma maquette = base de départ ; une base exportée de la maquette doit s'ouvrir telle quelle.
- Deux rôles : servir le frontend statique (copie chartée de la maquette) + l'API `/api/…`.
- Déploiement : pull (GitHub HTTPS public → `git pull` sur serveur → restart service). Le serveur ne pousse jamais. Pas de clé sur le serveur.
- Design : `docs/CHARTE-GRAPHIQUE.html` fait foi — copiée au premier commit (exigence du brief).
- Langue française partout (code, commits, UI). Commits préfixés `feat:`, `fix:`, `docs:`.
- Zéro secret committé (`.env` gitignoré) ; RGPD : purge + remplacement de base derrière garde admin.
- Toute action automatique = notifiée + journalisée ; matching hiérarchique (n° membre > email > nom/prénom > création), les cas incertains passent par l'écran de validation humaine.

## ✅ Décisions tranchées par le porteur (23 nov. 2026) — FIGÉES

1. **Auth** : mot de passe unique partagé + cookie de session (garde des endpoints sensibles ; hash SHA-256 dans `.env`)
2. **Sauvegarde** : nocturne — `sqlite3 .backup` → chiffrement AES-GCM → WebDAV Nextcloud (M4)
3. **Frontend** : monolithe — copie des pages maquette dans `public/` de ce dépôt
4. **Service** : port 3000 direct en LAN (`http://192.168.x.x:3000`)

Le code démarre : plan M0→M5 dans `docs/CONCEPTION.md` §6.

## 📦 État actuel

- Version **v1.6.13** (`package.json`, servie par `GET /api/sante`) — dernières PRs fusionnées : #90 (rappel visuel « cliquer ⬇ ADW préfill » dans Gimaweb) et #89 (type d'abo « aucun » renommé « Formation/Atelier » + bouton « Enregistrer » dans la modale renew).
- M0→M6 livrés et fusionnés ; la v1.5.x–v1.6.x a apporté les audits robustesse/sécurité/RGPD, la perf, l'API MEC native et le calendrier Nextcloud (CalDAV, lecture seule).
- Régression verte : `npm test` (17 suites fonctionnelles en boucle locale), `npm run lint` 0 erreur.
- Détail PR par PR, leçons et incidents : [`docs/HISTORIQUE.md`](docs/HISTORIQUE.md).

## 🧠 Leçons fondatrices (importées de la maquette)

1. PRs petites et ciblées, une fonctionnalité par PR ; l'utilisateur valide le merge (« go »).
2. `toISOString()` décale les dates en UTC+1 — toujours formater en local (isoLocal).
3. Les caractères réels dans les ancres de patch (pas de `\u2705`) ; jamais d'emoji en échappements.
4. Tests sur données réelles : une base vide n'exécute pas tous les chemins.
5. Conception avant code (skill pre-production du dépôt D0cm4c/skills).
6. Le plugin WP partenaire existe : `D0cm4c/plugin-wp-inscription-membre-atelier-du-web` (endpoint bookings server-to-server, + labels publics).

## 📋 Règles pour toute session

Les règles opérationnelles complètes — workflow, coordination inter-sessions, versionnement, règles de code/tests/frontend, interdits, vérifications par PR — sont dans **[`AGENTS.md`](AGENTS.md)**. En résumé : lire cette mémoire + la doc avant de toucher au code, vérifier `git status` / `gh pr list` avant toute PR, mettre à jour cette mémoire dans la même PR, ne jamais réécrire de zéro.
## Session ad0050 — libellé du bouton « Visite anonyme » (modale de pointage)

- Demande utilisateur : la mention « (1 €) » est retirée du bouton `anonVisitBtn` de la modale de pointage du dashboard (`public/index.html`). Le tarif de 1 € reste appliqué côté serveur (`TARIFS.visite`) — seul l'affichage change. Changement identique dans la maquette (repo app, `index.html`). Aucun test ne référait au libellé du bouton.

## Session 136067 — v1.6.8 : le contrat du PULL vérifié contre les vrais exports du site

- **Leçon** : la démo « vrais points » (exports WXR réels d'atelierduweb.be : 71 `mec-events` + 201 `mec-books`, mock = port fidèle de `module-bookings.php`) a montré que `sync-pull` v1.6.7 recevait l'enveloppe `{version,count,items}` du plugin mais n'en lisait que les tableaux bruts → `recus: 0` **silencieux** contre le vrai site. Toujours tester un flux d'intégration contre un **exemple réel de la réponse** (pas seulement contre son propre mock).
- **Contrat acté** : pull = `GET /wp-json/adw-mec/v1/inscriptions?since=&per_page=100&page=` → `{version,count,items:[{id,event_id,event_title,date,created,modified,name,email,count,status(post_status),member_no,fields}]}` ; Gimaweb aplati (`name`→first/last, `date`→`booked_at`, `publish`→CONFIRMED, `trash`→CANCELED). `member_no` = champ reg dont le libellé contient « membre » (pas encore présent dans le formulaire MEC au 03/12/2026 → matching par **email** en attendant).
- **Plugin** : `page`/`paged` ajouté à `/inscriptions` (sinon >100 réservations = mêmes 100 à chaque page).
- **Règle** : pagination côté Gimaweb = `per_page=100&page=N` + dédoublonnage par `id` + break si page < 100 ou aucun nouvel id.

## 🧩 Préfill MEC complet (branche vibe/prefill-complet-a67166)

- **Constat** : l'URL ouverte vers le site ne contenait que `adw_name`/`adw_email`/`adw_phone`/`adw_member_no` — et seulement si la fiche les a remplis (ex. Ibrahim Adiatou : nom + n° 4269 seulement). Adresse, CP, genre, statut, date de naissance n'étaient jamais envoyés.
- **Fix** : `booking.js` (`mecUrl` + helper `adwParams`) et `page-formation.js` (bloc liste d'attente) envoient désormais tous les champs de la fiche : `adw_date_naissance` (approchée AAAA-01-01, la fiche ne stocke que l'âge), `adw_adresse`, `adw_code_postal`, `adw_genre` (F/M/X), `adw_statut` (codes internes mappés vers les libellés MEC : travailleur→Travailleur.se, cpas→CPAS…).
- Côté site, le plugin WP v0.6.0 (module 4) remplit par `data-field-id` (26=membre, 2=naissance, 3=adresse, 4=CP, 5=tél, 6=genre, 7=statut) puis par libellé.


## 🐛 Fix import XML — entités des valeurs jamais décodées (branche vibe/fix-import-entites-xml-a67166)

- **Bug** : `decodeEntites` était définie mais jamais appelée ; `champsRecord` gardait le texte brut des champs. Conséquence : e-mails Access encodés `&#64;` perdus (`email_illisible`) ou corrompus, accents en `&#233;` en mojibake → matching des réservations par `LOWER(email)` cassé pour les membres importés.
- **Fix** : `champsRecord` applique `decodeEntites(enfant.texte)` ; `fromCharCode` → `fromCodePoint` (+ entités hex `&#xHHHH;`) dans `decodeEntites`/`decoderTag`.
- **Vérifié** : `jean&#64;example.be` → `jean@example.be`, `J&#233;r&#244;me` → `Jérôme` ; fixture m5d inchangée (1 email nettoyé du `#`, 1 `pas-un-email` toujours illisible, conforme aux assertions).

## 🛠 tools/reparer-emails.cjs — réparation des e-mails déjà en base (branche vibe/fix-import-entites-xml-a67166)

- Dry-run par défaut, `--apply` pour écrire. `DB_PATH` ou argument `.db`.
- Rejoue sur `members.email` les mêmes règles que l'import corrigé (PR #84) : décodage entités XML/`_xHHHH_`, coupe au `#`, validation `EMAIL_RE`.
- Limite connue (héritée du regex d'import) : partie locale accentuée non retenue (`Jérôme@x.be` → `me@x.be`) — comportement identique à l'import, à corriger des deux côtés si besoin un jour.
## 🪧 Session ad0050 (2) — type d'abo « aucun » renommé « Formation/Atelier » + bouton « Enregistrer » dans la modale renew

- **Demande utilisateur, 2 points** :
  1. Dans toutes les modales concernées, le type d'abo « Aucun » s'appelle désormais **« Formation/Atelier »** (la valeur en base reste `none` — filtres, API et import XML inchangés). Touchés : radios de la modale « Modifier/Ajouter le membre » et de `#renewAboModal` (`public/membres.html`), libellé `SUB_LABELS.none` (`app.js`, `page-membre.js`) et badge « sans abo » → « Formation/Atelier » (`dashboard.js`). Même renommage dans la maquette (repo app).
  2. Modale `#renewAboModal` : nouveau bouton **« 💾 Enregistrer »** (`renewAboSaveBtn`) qui sauve la formule + les dates **telles qu'affichées** via `modifierMembre` (PUT partiel), SANS lancer le renouvellement automatique — pour les ajustements manuels (ex. jours de fermeture ajoutés à la fin). Le bouton « ♻️ Renouveler l'abo » à double clic (aperçu `previewRenewal` puis confirmation) est conservé tel quel.
- Bumps cache : `app.js?v=47` (membres.html), `page-membre.js?v=25` (membre.html), `dashboard.js?v=52` (index.html).
- Test m7-dom : nouveau bloc « Enregistrer » (membre créé via API → `membres.html#renew=<id>` → dates éditées à la main → clic → vérif en base + modale fermée) ; description du test « Aucun » mise à jour.

## 🪧 Session ad0050 (3) — page « Salles » renommée « Planning » + jours en couleur alternée

- **Demande utilisateur, 2 points** :
  1. La page `salles.html` s'appelle désormais **« Planning »** (fichier/URL inchangés) : libellé nav sidebar (`layout.js`), `<title>`, topbar `data-title`, et les références textuelles « page Salles » (`settings.js`, `notifications.js`, `parametres.html`).
  2. Grille semaine du planning : les en-têtes de jours (`th.day-h`) étaient tous sur le même bandeau rouge `--primary` — **un jour sur deux passe en violet** (`--violet`) via une classe `alt` ajoutée dans `page-salles.js` + règle CSS `.room-planning th.day-h.alt`.
- Bumps cache : `styles.css?v=95`, `layout.js?v=14` (14 pages), `page-salles.js?v=6`, `settings.js?v=38`, `notifications.js?v=8` (12 pages, 2 pages étaient en v=3 → max+1). Même changement dans la maquette (repo app).
