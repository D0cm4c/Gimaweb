# Gimaweb — contrat API (miroir de l'issue app #150)

> **Issue miroir** demandée par le brief de transmission ([app #150](https://github.com/D0cm4c/Gestion-Membres-Inscriptions-de-l-Atelier-du-web/issues/150), §7).
> Le frontend (copie de la maquette) ne fait jamais de SQL direct : tout passe par l'objet `window.ADWDatabase`.
> Côté serveur, **chaque méthode devient un endpoint REST** (ou une commande serveur pour ce qui n'est plus du navigateur).

## Primitives → primitives HTTP

| Primitive maquette | Équivalent serveur | Notes |
|---|---|---|
| `init()` | néant (connexion au démarrage du serveur) | WAL activé |
| `queryAll(sql, params)` | `GET`/`POST` endpoints dédiés | **jamais de SQL passager par le réseau** (injection/abstraction) |
| `run(sql, params)` | endpoints dédiés (`POST/PUT/DELETE`) | idem |
| `persist()` / `flush()` | néant | persistance = le fichier SQLite du serveur |

## Endpoints REST (base `/api`)

### Membres
| Méthode maquette | Endpoint |
|---|---|
| CRUD dispersé + `nextMemberNo()` | `GET /api/membres` · `POST /api/membres` (n° auto #1000…) · `PUT /api/membres/:id` |
| `deleteMemberCompletely(id)` | `DELETE /api/membres/:id` — **cascade** visites+prints+inscriptions (RGPD) |
| `previewRenewal(id)` | `GET /api/membres/:id/renouvellement` |
| `renewSubscription(id, …)` | `POST /api/membres/:id/renouvellement` |
| `purgeAllPersonalData()` | `POST /api/rgpd/purge` — ⚠️ garde admin obligatoire |

### Visites & impressions
| Rôle | Endpoint |
|---|---|
| pointage (refus double pointage côté serveur) | `POST /api/visites` |
| **visite anonyme** (passage sans inscription, 1 €, motif baromètre FRB) | `POST /api/visites` `{anonyme: true, reason}` — `member_id` NULL en base (nullable depuis M5c) |
| historique visites d'un membre | `GET /api/membres/:id/visites` |
| impressions (solde, solder, effacer) | `POST /api/impressions` · `POST /api/membres/:id/impressions/solder` · `DELETE /api/membres/:id/impressions` |

### Membres — import XML (base Access)
| Rôle | Endpoint |
|---|---|
| aperçu sans écriture (modale d'import) | `POST /api/membres/import` `{xml, essai: true}` → `{analyses, avertissements}` |
| import réel (transaction, doublons `member_no` ignorés, notification `import_membres`) | `POST /api/membres/import` `{xml}` → 201 `{analyses, importes, doublons, avertissements}` |

Parseur serveur sans dépendance (`server/import-xml.js`), mappings identiques à la maquette (tags Access `_xHHHH_`, STATUS_MAP `orbem`→`cpas` etc., dates FR, âge, email). Garde : 401 sans session admin · 400 XML manquant/invalide · 413 > 50 Mo.

### Formations
| Méthode | Endpoint |
|---|---|
| `syncFormations(events)` | `POST /api/formations/sync` (le serveur fetch lui-même le flux WP — hors navigateur) |
| `listFormations()` | `GET /api/formations` |
| `getFormation(id)` / `getFormationByEventId(eid)` | `GET /api/formations/:id` (id interne ou event_id MEC) |
| `registerMemberToFormation` / `unregisterMemberFromFormation` | `POST` / `DELETE /api/formations/:fid/inscrits` |
| `getFormationAttendees(fid)` / `getMemberFormations(mid)` | `GET /api/formations/:fid/inscrits` · `GET /api/membres/:mid/formations` |
| `setFormationRoom` / `setFormationDates` / `getFormationDates` | `PUT /api/formations/:fid/salle` · `PUT /api/formations/:fid/dates` · inclus dans `GET /api/formations/:id` |
| `getRoomPlanning(mois)` / `getRoomConflicts(fid, rid)` | `GET /api/salles/planning?mois=YYYY-MM` · `GET /api/formations/:fid/conflits?salle=…` |
| `formationsWithoutRoom()` | `GET /api/formations/sans-salle` |
| `listFormationTitlesDistinct()` / `normalizeTitle(t)` | `GET /api/formations/titres` (normalisation faite serveur) |

### Listes d'attente
`addToWaitlist` · `removeFromWaitlist` · `getWaitlist` · `getMostWaitedFormations` · `getMemberWaitlist` · `matchWaitlistForFormation` · `migratePastFormationWaitlists` · `markWaitlistContacted`
→ `GET/POST/DELETE /api/listes-attente` · `POST /api/formations/:fid/liste-attente/match` · `PUT /api/listes-attente/:id/contacte`

### Inscriptions & paiements
`getPaymentLog` → `GET /api/formations/:fid/paiements` · `setFmPayment` / `setFmAttendance` → `PUT /api/formations/:fid/inscrits/:mid` (payment/attendance) — journal `fm_payment_log` côté serveur.

### Notifications
`notify` · `listNotifications` · `listNotificationsPreview` · `unreadNotificationsCount` · `markNotificationRead` · `markAllNotificationsRead` · `clearReadNotifications` · `clearNotifications`
→ `GET/POST /api/notifications` · `GET /api/notifications/avant-premiere` · `GET /api/notifications/non-lues` · `PUT /api/notifications/:id/lu` · `PUT /api/notifications/lues` · `DELETE /api/notifications/lues` (=tout lu) · `DELETE /api/notifications`.

**Règle gravée** (décision utilisateur) : toute action automatique est notifiée et journalisée ; tout rattachement incertain passe par l'écran de validation humaine.

### Réservations distantes + matching
| Méthode | Rôle |
|---|---|
| `upsertBookings(list)` | réception des réservations MEC — appelé par le **plugin WP** (server-to-server, secret) |
| `listUnprocessedBookings()` | file de validation (🧪 écran Formations) |
| `markBookingProcessed(id, action, memberId)` | traitements (linked/created/ignored/auto_linked) |
| `matchBookingToMember(booking)` | **matching hiérarchique : n° de membre > email exact (LOWER) > nom+prénom (candidats, jamais auto) > création** |
| `applyMirror()` | le site vend, l'app gère : désinscription locale auto quand la résa est annulée côté site — toujours notifiée |

→ `POST /api/bookings/upsert` (protégé par le secret du plugin) · `GET/PUT /api/parametres/secret-plugin` (garde admin — secret posé dans Paramètres, chiffré, masqué) · `POST /api/bookings/sync-pull` (session admin — pull de secours : tire `GET /wp-json/adw-mec/v1/inscriptions?since=…&per_page=100&page=N` avec `X-ADW-Secret: ADW_PULL_SECRET`, idempotent via `since` + dédoublonnage par id) · `GET /api/bookings/non-traites` · `PUT /api/bookings/:id/traitement` · matching exécuté serveur.

**Contrat du pull (v1.6.8)** : le plugin répond l'enveloppe `{ version, count, items: [...] }` avec des items `{ id, event_id, event_title, date, created, modified, name, email, count, status, member_no, fields }` (`status` = post_status WP : `publish`/`pending`/`trash`). `sync-pull` aplati ça en interne : `name` → `first_name`/`last_name`, `date` → `booked_at`, `publish`→`CONFIRMED`, `pending`→`PENDING`, `trash`→`CANCELED` (miroir de désinscription). Le format push (`first_name`, `last_name`, `booked_at`, `status: CONFIRMED|CANCELED`) reste accepté tel quel. Vérifié contre les vrais exports WXR d'atelierduweb.be (201 `mec-books`) — voir CHANGELOG v1.6.8.

### Salles, Suggestions, Tickets, Équipe
`listRooms/addRoom/renameRoom/deleteRoom` → `GET/POST/PUT/DELETE /api/salles` · `addSuggestion/listSuggestions/openSuggestionsCount/setSuggestionStatus` → `/api/suggestions` · `addTicket/getTicket/listTickets/updateTicket/deleteTicket/addTicketComment/listTicketComments` → `/api/tickets` (+ `/comments`) · `listTeamMembers/addTeamMember/deleteTeamMember` → `/api/equipe`.

### Agrégats (M5c — pages dashboard & statistiques)
| Rôle | Endpoint |
|---|---|
| dashboard en UN appel (KPI du jour/mois, agenda du jour, 6 visites récentes, impressions dues + top 3, tickets) | `GET /api/agregats/flot` |
| page Statistiques en UN appel (membres, visites/revenus, rétention, profil CP, motifs FRB, inclusion, statuts, cp_top10, genres, rapport annuel, heatmap 12 semaines, graphique 14 jours + 12 mois) | `GET /api/agregats/stats` |
| recherche globale topbar | `GET /api/recherche?q=…` (≥ 2 caractères) |

### Import / remplacement
`sauvegardeChiffree()` → `POST /api/base/sauvegarde` (AES-256-GCM, dépôt WebDAV Nextcloud, timer systemd 02:30). `replaceDatabase(fichier)` → `POST /api/base/remplacement` `{fichier_base64}` (JSON — `.db` SQLite ou `.aes` chiffré) — validation d'en-tête SQLite + `integrity_check`, adoption au redémarrage avec purge des `-wal`/`-shm` ; garde admin.

### Calendrier Nextcloud (v1.6.0 — CalDAV, lecture seule)
Le serveur fetch lui-même le calendrier Nextcloud (`REPORT calendar-query`, Basic auth `NEXTCLOUD_USER`/`NEXTCLOUD_PASS` du `.env`) — jamais le navigateur. Miroir en table `calendar_events` (uid iCal = clé naturelle, `raw` = VEVENT complet, `hash` = sync incrémentale).

| Rôle | Endpoint |
|---|---|
| config (carte Paramètres, masquée, garde admin) — **multi-calendriers** | `GET` / `PUT /api/calendrier/config` `{home_url?, actifs?, user?, pass?}` — `home_url` = home CalDAV `…/remote.php/dav/calendars/<user>/` (déduit de n'importe quelle URL CalDAV de calendrier), `actifs` = liste des noms de calendriers sélectionnés (`null` = tous), `user`/`pass` = **identifiants saisis dans la carte Paramètres** (champ vide = effacé, absent = conservé ; `.env` `NEXTCLOUD_USER`/`NEXTCLOUD_PASS` prioritaire si rempli) ; stocké en `settings`, `GET` renvoie `creds: {source, user, userPresente, passPresente, passMasquee}` — **jamais le mot de passe en clair** |
| découverte des calendriers du compte (garde admin) | `POST /api/calendrier/decouvrir` → `{calendriers: [{nom, urlMasquee, actif}]}` (PROPFIND Depth:1 sur le home) |
| sync manuelle (garde admin) | `POST /api/calendrier/sync` → `{total, ajoutes, misAJour, inchanges, retires, annules, decouverts, calendriers: [par calendrier]}` — REPORT sur **chaque calendrier actif**, atomique, notifiée ; **miroir** : événement annulé/supprimé côté Nextcloud → location liée supprimée + notifiée |
| file de revue + historique | `GET /api/calendrier/evenements?filtre=non-traites\|traites\|tous&calendrier=<nom>&du=AAAA-MM-JJ&au=AAAA-MM-JJ` — chaque ligne porte `creneaux_proposes` (AM/PM dérivés des horaires) |
| détail d'un événement (raw parsé) | `GET /api/calendrier/evenements/:uid` |
| revue un par un (garde admin) | `PUT /api/calendrier/evenements/:uid/traiter` `{action: 'location', room_id, dates?: [{date, slot, room_id?, animateur?}], titre?, animateur?, contact?, notes?}` (dates absentes = créneaux proposés) ou `{action: 'ignorer'}` — 409 si déjà traité ; `location` crée/met à jour une **vraie location** (`locations.calendar_uid`) en UNE transaction |
| aperçu des conflits avant création (garde admin) | `POST /api/calendrier/conflits` `{room_id, dates}` |

## Le schéma

Consolidé dans [`server/schema.sql`](../server/schema.sql) — 16 tables de la maquette + tables serveur (`settings`, `audit_log`, `calendar_events` v1.6.0…), migrations historiques incluses. Une base de la maquette (export `.db`) doit s'ouvrir **telle quelle** sur le serveur.

**member_no (v1.6.8)** : champ reg du formulaire MEC dont le libellé contient « membre » (ex. « Numéro de membre (Optionnel) »). Format accepté des deux côtés : `^(?:ADW[\s-]*)?\d{3,}$` (ex. `1234`, `ADW-1234`). Toute autre valeur (adresse, texte libre) est ignorée — jamais de faux match certain. Matching : n° de membre (certain) > e-mail exact (certain) > nom+prénom (candidats, jamais auto).

## Import manuel des réservations (export CSV MEC) — v1.6.14

`POST /api/bookings/import-csv` — session admin requise.
Body : JSON `{ "csv": "..." }` (ou `text/csv` brut, limite 8 Mo) ; `?essai=1` ou `{ "essai": true }` = dry-run.

- Le CSV est l'export MEC « Bookings » (admin WP → Bookings → Export) : colonne `ID` = id de réservation MEC = **clé naturelle** → import **idempotent** (jamais de doublon ; les IDs connus sont mis à jour).
- Le CSV ne contient que le **titre** de l'événement : `event_id` est résolu par titre normalisé + date d'occurrence (`formation_dates`) contre les formations syncées. Titres non résolus → `rapport.nonResolus`.
- Garde `member_no` (v1.6.8) : seul `ADW-1234` / `1234` est retenu (le bloc champs perso de l'export peut être décalé — ex. une adresse dans « Numéro de membre » → rejetée, avertissement).
- Réponse : `{ lus, lignesUtiles, ajoutes, maj, doublonsFichier, nonResolus[], avertissements[], autoLies, desinscriptions, applique }`.
- CLI équivalent (SSH) : `node tools/import-bookings-csv.js <db> <export.csv> [--apply]` (dry-run par défaut).

### v1.6.18 — champs du formulaire + doublons

- Colonne `bookings_remote.details` (JSON) : `{ evenement, date_occ, dates_occ, reg? }` — `reg` = champs perso du formulaire MEC lus dans l'export (naissance, adresse, cp, tel, genre, statut ; placeholders `-`/`---` ignorés). Upsert en `COALESCE` : un pull ultérieur ne les efface pas.
- Au rattachement (auto n°/email ou validation manuelle `linked`/`created`) : champs **vides** du membre remplis depuis `reg` (âge depuis la naissance, adresse, CP, tél, genre, statut normalisé).
- **Doublon** (ID déjà en base au ré-import) : infos du membre rattaché **mises à jour** (`ecraser`), inscription **déplacée** si l'event_id re-résolu diffère (`inscriptionsDeplacees`), résa « ignorée » de nouveau résolue remise dans la file (`reprisIgnores`). Un ré-import non résolu n'efface jamais un event_id déjà résolu.
- Rapport enrichi : `champsMembresRemplis`, `champsMembresMaj`, `inscriptionsDeplacees`, `reprisIgnores`, `separateur`, `colonnes`.
- v1.6.19 : `inscriptionsReparees` — inscription supprimée localement (✖) mais résa toujours active côté site → **restaurée** au ré-import.
- v1.6.24 : dates ISO `YYYY-MM-DD[ HH:MM:SS]` reconnues (vrai export MEC, séparateur tab) en plus de `J/M/AA`.
- v1.6.23 : rapport + `formationsEnBase`, `formationsAvecDates`, `nonResolus[].titreConnu`/`passee` (diagnostic) ; `normaliserTitre` insensible aux accents ; le frontend lit le CSV avec sniffing UTF-8/Windows-1252.
- v1.6.22 : **jamais de vidage d'event_id au ré-import** (un doublon garde son event_id même si la date ne re-matche rien — anti « plus personne d'inscrit ») + correspondance **mois/jour** sur `start_date` des formations sans `formation_dates` (rattrape les extraits sans année), unique-candidat uniquement.
- v1.6.21 : non résolu + date passée → `passee: true` dans `nonResolus`, `nonResolusPassees`, auto-ignoré (`ignored_passe`) ; date future non résolue → reste en file de revue.
- v1.6.20 : résolution **stricte** par date (colonne date présente = jamais de repli « plus récent » ; plage +370 j unique-candidat uniquement ; heure optionnelle dans les dates) + `versNonResolus` (ré-import : date non résolue → inscription détachée, résa en revue).
- Frontend : la modale 📥 fait un **dry-run** à la sélection du fichier, affiche le rapport, et n'écrit qu'après **confirmation** (bouton ✅ + `confirm()`).


## Lecture des formations non bloquante — v1.6.15

`GET /api/formations` répond **depuis la base** sans attendre le site. Si les données sont périmées (> 15 min), une synchro est lancée en **arrière-plan** et le header `X-Sync-En-Cours: 1` est posé sur cette réponse (une seule synchro à la fois, partagée avec `POST /api/formations/sync`). Le bouton 🔄 (`POST /api/formations/sync`) reste synchrone : il attend la fin de la synchro et renvoie le bilan `{total, ajoutees, misesAJour, retirees}` (502 si le site est injoignable).
