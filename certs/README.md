# Certificats SSL locaux — Gimaweb

Usage local uniquement (localhost / 127.0.0.1 / gimaweb.local). Aucune valeur publique.

## Fichiers

- `ca.crt` — autorité de certification locale « Gimaweb Local CA » (valable 10 ans). **À installer comme racine de confiance sur chaque poste** (une seule fois) : c'est l'« exception ».
- `gimaweb.crt` — certificat serveur signé par la CA locale (valable ~2 ans), SAN : `localhost`, `gimaweb.local`, `127.0.0.1`, `::1`.
- `ca.key`, `gimaweb.key` — clés privées, **gitignorées, ne jamais diffuser**.

## Exception sur les postes

- **Windows** : double-clic sur `ca.crt` → Installer le certificat → « Ordinateur local » → « Placer dans : Autorités de certification racines de confiance ».
- **macOS** : Trousseau d'accès → importer `ca.crt` → définir « Toujours approuver ».
- **Linux** : `sudo cp ca.crt /usr/local/share/ca-certificates/gimaweb-local.crt && sudo update-ca-certificates`.
- Alternative navigateur seul : à la première visite en `https://`, ajouter une exception de sécurité.

## Servir Gimaweb en HTTPS local

```bash
# serveur statique simple, loopback uniquement
openssl s_server -accept 127.0.0.1:8443 -cert gimaweb.crt -key gimaweb.key -www
# ou avec un serveur de fichiers (ex. npx serve / python) derrière un proxy TLS local
```

Puis ouvrir `https://localhost:8443/` (ou `https://gimaweb.local/` avec `127.0.0.1 gimaweb.local` dans le hosts).

## Régénérer le certificat serveur (sans toucher aux postes)

```bash
openssl req -newkey rsa:2048 -nodes -keyout gimaweb.key -out gimaweb.csr -subj "/C=BE/O=Atelier du Web/OU=Dev local/CN=localhost"
printf 'subjectAltName=DNS:localhost,DNS:gimaweb.local,IP:127.0.0.1,IP:::1\nextendedKeyUsage=serverAuth\n' > san.ext
openssl x509 -req -in gimaweb.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out gimaweb.crt -days 825 -extfile san.ext
```
