# Gimaweb — l'app serveur de l'Atelier du web

**Version serveur** (produit final) de la gestion des membres, formations et inscriptions de l'[Atelier du web](https://atelierduweb.be) (EPN de Saint-Gilles) : **une seule base SQLite partagée**, servie aux postes de l'asbl en HTTP sur le réseau local.

> La maquette de développement reste sur GitHub Pages : [`D0cm4c/Gestion-Membres-Inscriptions-de-l-Atelier-du-web`](https://github.com/D0cm4c/Gestion-Membres-Inscriptions-de-l-Atelier-du-web) (labo). Le contrat de transmission entre les deux : [issue app #150](https://github.com/D0cm4c/Gestion-Membres-Inscriptions-de-l-Atelier-du-web/issues/150) + [docs/CONTRAT-API.md](docs/CONTRAT-API.md).

## Documentation

| Doc | Rôle |
|---|---|
| [`CONTEXT.md`](CONTEXT.md) | Mémoire vivante du projet (première lecture) |
| [`AGENTS.md`](AGENTS.md) | Règles et méthodo des sessions IA (workflow, coordination, versionnement, règles de code/tests/frontend) |
| [`docs/HISTORIQUE.md`](docs/HISTORIQUE.md) | Historique détaillé PR par PR (leçons, incidents) |
| [`CHANGELOG.md`](CHANGELOG.md) | Versions publiées, incrémentées à chaque mise en production |
| [`docs/CONCEPTION.md`](docs/CONCEPTION.md) | Phase de pré-production : architecture, options pesées, décisions figées / à valider, plan M0→M5 |
| [`docs/CONTRAT-API.md`](docs/CONTRAT-API.md) | Contrat de l'API REST (miroir de l'issue app #150) |
| [`server/schema.sql`](server/schema.sql) | Schéma SQLite consolidé (21 tables : 16 maquette + `settings`, `audit_log`, `calendar_events` v1.6.0…) |
| [`docs/CHARTE-GRAPHIQUE.html`](docs/CHARTE-GRAPHIQUE.html) | La charte design qui fait foi |
| [`docs/ADMINISTRATION.md`](docs/ADMINISTRATION.md) | Installation serveur, systemd + sauvegarde nocturne 02:30, restauration |

## État du chantier (v1.6.13)

M0→M6 livrés et fusionnés : toutes les pages maquette migrées sur le client HTTP (`public/adw-client.js`) — **zéro SQL navigateur** — agrégats dashboard/stats calculés serveur, import XML Access (`POST /api/membres/import`), visites anonymes (1 €), sauvegarde chiffrée + restauration, API MEC native, calendrier Nextcloud (CalDAV). Régression verte : `npm test` (17 suites fonctionnelles en boucle locale), `npm run lint` 0 erreur. Historique détaillé : [docs/HISTORIQUE.md](docs/HISTORIQUE.md).
