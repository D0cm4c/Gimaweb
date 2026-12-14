(function () {
    'use strict';

    // Layout partagé — sidebar + topbar générés ici pour toutes les pages.
    // Injection synchrone : layout.js doit être le PREMIER script de la page,
    // avant theme.js / nav.js / openstatus.js / notifications.js / etc.
    //
    // Marqueurs dans le HTML des pages :
    //   <div data-layout-sidebar></div>
    //   <div data-layout-topbar
    //        data-title="Membres"
    //        data-title-id="pageTitle"            (optionnel : id sur le <h1>)
    //        data-back-href="membres.html"       (optionnel : bouton retour)
    //        data-back-label="Retour aux membres"
    //        data-search-id="searchInput"        (optionnel : barre de recherche)
    //        data-search-label="Rechercher un membre"
    //        data-search-placeholder="Nom, prénom ou n° de membre..."></div>

    var SIDEBAR_HTML =
        '<aside class="sidebar">' +
        '<a class="brand" href="index.html">' +
        '<span class="brand-mark" aria-hidden="true">AW</span>' +
        '<span class="brand-text">' +
        '<span class="brand-name">Atelier du Web</span>' +
        '<span class="brand-sub">EPN \u00b7 Saint-Gilles</span>' +
        '</span>' +
        '</a>' +
        '<nav class="side-nav" aria-label="Navigation principale" id="sidebarNav">' +
        '<a href="index.html"><span class="nav-ico" aria-hidden="true">\uD83D\uDCCA</span> Tableau de bord</a>' +
        '<a href="membres.html"><span class="nav-ico" aria-hidden="true">\uD83D\uDC65</span> Membres</a>' +
        '<a href="formations.html"><span class="nav-ico" aria-hidden="true">\uD83C\uDF93</span> Formations</a>' +
        '<a href="salles.html"><span class="nav-ico" aria-hidden="true">\uD83D\uDCC5</span> Salles</a>' +
        '<a href="locations.html"><span class="nav-ico" aria-hidden="true">\uD83D\uDD11</span> Locations</a>' +
        '<a href="tickets.html"><span class="nav-ico" aria-hidden="true">\uD83D\uDEE0\uFE0F</span> Incidents</a>' +
        '<a href="stats.html"><span class="nav-ico" aria-hidden="true">\uD83D\uDCCA</span> Statistiques</a>' +
        '<a href="notifications.html"><span class="nav-ico" aria-hidden="true">\uD83D\uDD14</span> Notifications<span class="nav-badge" id="navNotifBadge" hidden></span></a>' +
        '<a href="parametres.html" id="navParametres"><span class="nav-ico" aria-hidden="true">\u2699\uFE0F</span> Paramètres</a>' +
        '<div class="side-subnav" id="sideSubnav" hidden></div>' +
        '</nav>' +
        '<div class="side-extra">' +
        '<a href="suggestions.html"><span class="nav-ico" aria-hidden="true">\uD83D\uDCA1</span> Suggestions</a>' +
        '</div>' +
        '<div class="sidebar-footer">' +
        '<div class="side-version" id="adwVersion">Gimaweb</div>' +
        '<a class="side-external" href="https://atelierduweb.be" target="_blank" rel="noopener">\uD83C\uDF10 atelierduweb.be</a>' +
        '</div>' +
        '</aside>';

    function topbarHtml(cfg) {
        var html = '<header class="topbar">';
        html += '<button class="nav-toggle" id="navToggle" aria-expanded="false" aria-controls="sidebarNav" aria-label="Ouvrir la navigation">\u2630</button>';
        if (cfg.backHref) {
            html += '<a class="btn btn-secondary btn-small" href="' + cfg.backHref + '">\u2190 ' + cfg.backLabel + '</a>';
        }
        html += '<h1 class="topbar-title"' + (cfg.titleId ? ' id="' + cfg.titleId + '"' : '') + '>' + cfg.title + '</h1>';
        if (cfg.searchId) {
            html += '<div class="search-bar">';
            html += '<span class="search-icon" aria-hidden="true">\uD83D\uDD0D</span>';
            html += '<label for="' + cfg.searchId + '" style="position:absolute;left:-9999px">' + cfg.searchLabel + '</label>';
            html += '<input type="text" id="' + cfg.searchId + '" placeholder="' + cfg.searchPlaceholder + '">';
            html += '</div>';
        }
        html += '<p class="topbar-date" id="todayDate"></p>';
        html += '<span class="open-status" id="openStatus" role="status" aria-live="polite"></span>';
        html += '<span id="notifCenter"></span>';
        html += '<button class="theme-toggle" id="themeToggle" title="Basculer le thème" aria-label="Basculer entre thème clair et sombre">\uD83C\uDF17</button>';
        html += '</header>';
        return html;
    }

    function mount() {
        var sidebarSlot = document.querySelector('[data-layout-sidebar]');
        if (sidebarSlot) {
            sidebarSlot.outerHTML = SIDEBAR_HTML;
            var page = location.pathname.split('/').pop() || 'index.html';
            var active = document.querySelector('.side-nav a[href="' + page + '"]');
            if (active) {
                active.classList.add('active');
                active.setAttribute('aria-current', 'page');
            }
            // Sous-menu contextuel : dans Paramètres, ancres vers chaque carte (section.settings-card[id])
            var subnav = document.getElementById('sideSubnav');
            if (subnav && page === 'parametres.html') {
                var cards = document.querySelectorAll('.settings-card[id]');
                if (cards.length) {
                    Array.prototype.forEach.call(cards, function (c) {
                        var a = document.createElement('a');
                        a.href = '#' + c.id;
                        var h = c.querySelector('h2');
                        a.textContent = h ? h.textContent.trim() : c.id;
                        subnav.appendChild(a);
                    });
                    subnav.hidden = false;
                }
            }
            // Version de l'app (package.json serveur, via /api/sante) — affichée en bas de la sidebar
            fetch('/api/sante').then(function (r) { return r.json(); }).then(function (s) {
                var v = document.getElementById('adwVersion');
                if (v && s && s.version) v.textContent = 'Gimaweb v' + s.version;
            }).catch(function () { /* silencieux */ });
        }

        var topbarSlot = document.querySelector('[data-layout-topbar]');
        if (topbarSlot) {
            var d = topbarSlot.dataset;
            topbarSlot.outerHTML = topbarHtml({
                title: d.title || '',
                titleId: d.titleId || '',
                backHref: d.backHref || '',
                backLabel: d.backLabel || 'Retour',
                searchId: d.searchId || '',
                searchLabel: d.searchLabel || 'Rechercher',
                searchPlaceholder: d.searchPlaceholder || 'Rechercher...'
            });
        }
    }

    // Rappel préfill (bookmarklet « ⭐ ADW préfill ») quand un onglet du site
    // atelierduweb.be vient de s'ouvrir pour réserver un membre.
    window.ADWRappelPrefill = function (member) {
        var b = document.createElement('div');
        b.id = 'adw-rappel-prefill';
        b.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;max-width:340px;background:#fff8e1;border:1px solid #e0b400;border-radius:8px;padding:12px 14px;box-shadow:0 4px 16px rgba(0,0,0,.25);font:14px/1.4 sans-serif;color:#333;';
        var nom = member ? (member.first_name + ' ' + member.last_name) : 'le membre';
        b.innerHTML = '📌 <strong>Onglet ouvert sur le site</strong> pour <strong>' + window.ADWEscape.html(nom) + '</strong>.<br>'
            + 'Dans cet onglet, clique le favori <strong>⭐ ADW préfill</strong> de ta barre de favoris pour remplir le formulaire automatiquement.<br>'
            + '<a href="parametres.html#card-prefill">Installer le favori ⭐ (Paramètres)</a>';
        var btn = document.createElement('button');
        btn.textContent = 'OK, compris';
        btn.style.cssText = 'margin-top:8px;';
        btn.onclick = function () { b.remove(); };
        b.appendChild(btn);
        document.body.appendChild(b);
        setTimeout(function () { if (b.parentNode) { b.remove(); } }, 30000); // auto-fermeture 30 s
    };

    mount();
})();
