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
