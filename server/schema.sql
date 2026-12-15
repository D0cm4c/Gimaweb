-- Gimaweb — schéma SQLite consolidé (base de départ du serveur)
-- Source : db.js (ensureSchema) de la maquette D0cm4c/Gestion-Membres-Inscriptions-de-l-Atelier-du-web,
-- issue #150 §3. Les migrations historiques de la maquette (ALTER TABLE) sont ici
-- consolidées dans les CREATE TABLE définitifs — une base vierge n'a pas à les rejouer.

CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    age INTEGER,
    phone TEXT,
    email TEXT,
    address TEXT,
    start_date TEXT,
    end_date TEXT,
    subscription TEXT DEFAULT 'none',      -- none | monthly | yearly
    member_no INTEGER UNIQUE,              -- n° auto 4 chiffres (#1000…)
    postal_code TEXT,
    gender TEXT,
    social_status TEXT,                    -- cpas | actiris | travailleur… (couleurs consacrées dans l'UI)
    first_start_date TEXT,                 -- 1re inscription historique (préservée aux renouvellements)
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_members_no ON members(member_no);
CREATE INDEX IF NOT EXISTS idx_members_enddate ON members(end_date);        -- alertes d'expiration (audit oct. 2026)
CREATE INDEX IF NOT EXISTS idx_members_email_lower ON members(LOWER(email)); -- matching bookings par email (audit nov. 2026, perf)

CREATE TABLE IF NOT EXISTS visits (
    id TEXT PRIMARY KEY,
    member_id TEXT,                            -- NULL = visite anonyme (M5c), sinon FK membre
    visit_date TEXT NOT NULL,
    amount REAL DEFAULT 1.0,
    reason TEXT,                            -- motif de visite, vocabulaire baromètre FRB 2026 (nov. 2026)
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_visits_member_date ON visits(member_id, visit_date);  -- dashboard + fiche membre

CREATE TABLE IF NOT EXISTS prints (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    print_date TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('bw', 'color')),
    amount REAL NOT NULL,
    paid INTEGER DEFAULT 0,
    paid_date TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_prints_member_paid ON prints(member_id, paid); -- solde d'impressions par membre sans scan de table (audit nov. 2026, perf)

CREATE TABLE IF NOT EXISTS formations (
    id TEXT PRIMARY KEY,
    event_id TEXT UNIQUE,                   -- event_id M.E. Calendar = clé naturelle
    title TEXT NOT NULL,
    start_date TEXT,
    date_text TEXT,
    time_label TEXT,
    duration TEXT,
    excerpt TEXT,
    url TEXT,
    categories TEXT,
    price REAL,
    organizer TEXT,
    location TEXT,
    labels TEXT,
    mec_availability TEXT,                  -- v1.6.5 : JSON wp-json mec_availability {limit, booked, left, full, unlimited} (fallback « Complet » issue #75)
    room_id TEXT,
    synced_at TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS formations_members (
    id TEXT PRIMARY KEY,
    formation_id TEXT NOT NULL,
    member_id TEXT NOT NULL,
    registered_at TEXT DEFAULT (datetime('now')),
    payment TEXT,                           -- bancontact | cash | NULL (oct. 2026)
    attendance TEXT,                        -- present | canceled | NULL
    payment_at TEXT,
    UNIQUE(formation_id, member_id),
    FOREIGN KEY (formation_id) REFERENCES formations(id) ON DELETE CASCADE,
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS formation_dates (
    id TEXT PRIMARY KEY,
    formation_id TEXT NOT NULL,
    date TEXT NOT NULL,
    slot TEXT NOT NULL CHECK (slot IN ('AM', 'PM')),   -- Matin 9h30-12h30 / Après-midi 13h30-16h30
    UNIQUE(formation_id, date, slot),
    FOREIGN KEY (formation_id) REFERENCES formations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_fdates ON formation_dates(date, slot);

CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    capacity INTEGER,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,                     -- sync_formations | auto_link | auto_unlink | awaiting_validation | member_created | info | error
    severity TEXT NOT NULL DEFAULT 'info',  -- info | success | warning | danger
    message TEXT NOT NULL,
    details TEXT,                           -- JSON optionnel
    is_read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_unread ON notifications(is_read, created_at);

CREATE TABLE IF NOT EXISTS bookings_remote (
    id TEXT PRIMARY KEY,                    -- id de réservation MEC (clé naturelle)
    event_id TEXT,
    member_no INTEGER,                      -- champ optionnel saisi par l'usager (maillon fort du matching)
    first_name TEXT,
    last_name TEXT,
    email TEXT,
    booked_at TEXT,
    status TEXT,                            -- confirmed | pending | canceled…
    synced_at TEXT,
    processed INTEGER DEFAULT 0,
    processed_action TEXT,                  -- linked | created | ignored | auto_linked
    processed_at TEXT,
    local_member_id TEXT,
    details TEXT                            -- v1.6.18 : JSON import CSV (titre/date événement + champs perso du formulaire MEC)
);
CREATE INDEX IF NOT EXISTS idx_booking_unprocessed ON bookings_remote(processed, booked_at);

CREATE TABLE IF NOT EXISTS suggestions (
    id TEXT PRIMARY KEY,
    message TEXT NOT NULL,
    page TEXT,
    author TEXT,
    status TEXT DEFAULT 'open',             -- open | done | discarded
    created_at TEXT DEFAULT (datetime('now')),
    handled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sugg_status ON suggestions(status, created_at);

CREATE TABLE IF NOT EXISTS fm_payment_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    formation_id TEXT NOT NULL,
    member_id TEXT NOT NULL,
    action TEXT NOT NULL,                   -- paid | cleared
    method TEXT,                            -- bancontact | cash (NULL si cleared)
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fmpaylog ON fm_payment_log(formation_id, member_id, created_at);

CREATE TABLE IF NOT EXISTS waitlist (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    formation_event_id TEXT,               -- si la formation existe (fiche)
    formation_title TEXT NOT NULL,          -- intitulé (ou texte libre pour une future session)
    status TEXT DEFAULT 'waiting',          -- waiting | contacted | enrolled
    contacted_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_waitlist ON waitlist(member_id, formation_event_id);

CREATE TABLE IF NOT EXISTS tickets (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT DEFAULT 'other',           -- computer | printer | network | software | furniture | other
    equipment TEXT,
    priority TEXT DEFAULT 'normal',         -- low | normal | high | urgent
    status TEXT DEFAULT 'open',             -- open | in_progress | resolved | closed
    assignee TEXT,                          -- texte libre (pas de comptes)
    created_by TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, priority, created_at);

CREATE TABLE IF NOT EXISTS ticket_comments (
    id TEXT PRIMARY KEY,
    ticket_id TEXT NOT NULL,
    author TEXT,
    message TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_tcomments ON ticket_comments(ticket_id, created_at);

CREATE TABLE IF NOT EXISTS team_members (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
);

-- Salles par défaut (seed, premier démarrage seulement — à faire côté code applicatif)
-- Grande salle (15), Petite salle (8), Cyber-espace (25)

-- ==== v1.5.0 : locations de salles (locations.html / location.html) ====
-- L'Atelier loue ses salles (avec ou sans animateur). Interne à Gimaweb uniquement :
-- ces locations n'existent PAS sur le site public (pas d'inscriptions, pas de sync ascendante).
-- Elles occupent les créneaux horaires de l'Atelier (AM 9h30-12h30 / PM 13h30-16h30) et
-- interagissent avec les conflits du planning des salles.
CREATE TABLE IF NOT EXISTS locations (
    id TEXT PRIMARY KEY,
    titre TEXT NOT NULL,
    room_id TEXT REFERENCES rooms(id),
    animateur TEXT,
    contact TEXT,
    notes TEXT,
    created_at TEXT,
    calendar_uid TEXT                      -- v1.6.0 : UID iCal de l'événement Nextcloud source (NULL = saisie manuelle)
);
-- PAS d'index ici sur calendar_uid : sur une base existante (sans la colonne), schema.sql
-- plante au boot (CREATE TABLE en no-op, CREATE INDEX en erreur). L'index est créé dans
-- serveur.js APRÈS la migration ALTER (voir migration v1.6.0).
CREATE TABLE IF NOT EXISTS location_dates (
    id TEXT PRIMARY KEY,
    location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    slot TEXT NOT NULL CHECK (slot IN ('AM', 'PM')),
    room_id TEXT, -- v1.5.6 : salle PAR DATE (NULL = celle de la location)
    animateur TEXT, -- v1.5.8 : animateur PAR DATE (NULL = celui de la location)
    UNIQUE (location_id, date, slot)
);
CREATE INDEX IF NOT EXISTS idx_location_dates_date ON location_dates(date);

-- ==== v1.6.0 : intégration calendrier Nextcloud (CalDAV, lecture seule) ====
-- calendar_events = miroir des événements d'un calendrier Nextcloud (clé naturelle : UID iCal).
-- raw = le VEVENT complet en JSON (scalabilité : tout futur besoin se lit là, sans re-fetch) ;
-- hash = détection des changements (sync incrémentale, seuls les modifiés sont re-traités) ;
-- processed/action/location_id = file de revue humaine (même pattern que bookings_remote) :
-- un événement marqué « location » crée une VRAIE location (locations.calendar_uid = lien retour ;
-- annulation/suppression côté Nextcloud = miroir : la location liée est supprimée et notifiée).
CREATE TABLE IF NOT EXISTS calendar_events (
    uid TEXT PRIMARY KEY,                   -- UID iCal (clé naturelle)
    calendar TEXT,                          -- nom du calendrier source (plusieurs calendriers possibles)
    summary TEXT,
    description TEXT,
    location TEXT,
    organizer TEXT,
    dtstart TEXT,                           -- ISO 8601 UTC
    dtend TEXT,                             -- ISO 8601 UTC
    allday INTEGER DEFAULT 0,
    rrule TEXT,
    status TEXT DEFAULT 'CONFIRMED',        -- CONFIRMED | TENTATIVE | CANCELLED
    raw TEXT,                               -- VEVENT complet (JSON)
    hash TEXT,                              -- sha256 du bloc VEVENT brut
    processed INTEGER DEFAULT 0,
    action TEXT,                            -- location | ignored
    processed_at TEXT,
    location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
    synced_at TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cal_unprocessed ON calendar_events(processed, dtstart);

-- v1.5.12 : réglages applicatifs (clé API M.E. Calendar posée depuis la page Paramètres)
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);

-- v1.5.24 : journal d'audit minimal (évaluation RGPD de l'audit nov. 2026, validée par le porteur)
-- poste émetteur (IP), horodatage, opération. JAMAIS de contenu de requête (données personnelles).
CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    horodatage TEXT NOT NULL,
    poste TEXT,
    methode TEXT NOT NULL,
    route TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_horodatage ON audit_log(horodatage);
