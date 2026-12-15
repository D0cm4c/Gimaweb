# Extension « ADW préfill » (Firefox / Chrome)

Pré-remplit automatiquement le formulaire de réservation M.E. Calendar sur
atelierduweb.be quand l'URL ouverte contient des paramètres `adw_*`
(c'est Gimaweb qui les ajoute quand on clique « Réserver sur le site »).

Même code que le bookmarklet v1.4 (source : plugin WordPress ADW MEC API v0.6.1,
module préfill) — `content.js`.

## Installation

### Test temporaire (Firefox)
1. `about:debugging` → « Ce Firefox » → « Charger un module temporaire… »
2. Choisir `manifest.json` de ce dossier.
3. L'extension disparaît à la fermeture de Firefox → recharger à chaque session.

### Installation permanente à l'équipe
- **Firefox** : signer via AMO (compte développeur gratuit) ou déployer avec la
  policy `xpinstall.signatures.required=false` sur les postes de l'Atelier.
- **Chrome/Edge** : empaqueter (`chrome://extensions` → « Empaqueter une extension »)
  ou Chrome Web Store privé.

## Mise à jour du code
Recopier le corps de `public/bookmarklet-prefill.js` (sans le préfixe `javascript:`)
dans `content.js`, en gardant le garde-fou `adw_` en tête du fichier. Bump la
`version` du manifest.
