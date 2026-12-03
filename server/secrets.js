// Gimaweb — secrets stockés en base (table settings) : chiffrement AES-256-GCM (v1.6.2).
// La clé est dérivée de ADMIN_HASH_SHA256 (requis au boot, jamais stocké en base) : changer le
// mot de passe admin rend les anciens secrets illisibles → traités comme absents (à ressaisir),
// ce qui est sûr par défaut. Format stocké : "v1:<iv hex>:<tag hex>:<chiffre hex>".
import crypto from 'crypto';

const PREFIXE = 'v1:';

const cleChiffrement = () => crypto.createHash('sha256')
    .update('gimaweb/secrets/v1|' + (process.env.ADMIN_HASH_SHA256 || ''), 'utf8')
    .digest(); // 32 octets = AES-256

// clair -> "v1:..." (chiffré) ; chaîne vide -> chaîne vide
export const chiffrerSecret = (clair) => {
    const s = String(clair ?? '');
    if (!s) return '';
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', cleChiffrement(), iv);
    const chiffre = Buffer.concat([c.update(s, 'utf8'), c.final()]);
    return PREFIXE + iv.toString('hex') + ':' + c.getAuthTag().toString('hex') + ':' + chiffre.toString('hex');
};

// "v1:..." -> clair ; valeur legacy sans préfixe (écrite en clair avant v1.6.2) -> renvoyée telle
// quelle (migration transparente : le candidat la rechiffre à la prochaine écriture) ;
// échec de déchiffrement (clé changée) -> '' = secret illisible, traité comme absent
export const dechiffrerSecret = (valeur) => {
    const s = String(valeur ?? '');
    if (!s) return '';
    if (!s.startsWith(PREFIXE)) return s;
    try {
        const [, ivH, tagH, dataH] = s.split(':');
        const d = crypto.createDecipheriv('aes-256-gcm', cleChiffrement(), Buffer.from(ivH, 'hex'));
        d.setAuthTag(Buffer.from(tagH, 'hex'));
        return Buffer.concat([d.update(Buffer.from(dataH, 'hex')), d.final()]).toString('utf8');
    } catch {
        return '';
    }
};
