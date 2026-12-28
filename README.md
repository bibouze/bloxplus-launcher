# BloxPlus Launcher

Un launcher Roblox pour Windows, plus beau et plus léger que celui d'origine, avec un onglet **Admins**, une **optimisation automatique** selon ton PC, 4 langues et des thèmes clair et sombre.

- **Remplace le launcher Roblox** : BloxPlus installe et met à jour Roblox lui-même et ouvre les liens `roblox://`.
- **Mode de jeu léger** : BloxPlus se ferme pendant la partie et revient à la fermeture de Roblox.

![Accueil](docs/home.png)

## Fonctions

| Onglet | Ce qu'il fait |
| --- | --- |
| **Accueil** | Bouton Jouer, rejoindre un jeu par ID ou lien, temps de jeu total / du jour, niveau et XP, graphique des 7 derniers jours, jeux récents. |
| **Jeux & serveurs** | Recherche de jeux, tendances, favoris. Pour chaque jeu : liste des serveurs publics avec ping, FPS et remplissage, bouton « Meilleur serveur » (ping le plus bas) et « Petit serveur ». |
| **Amis** | Amis en ligne / en jeu, bouton Rejoindre, « vu en ligne pour la dernière fois » mémorisé par le launcher, notifications de connexion. |
| **Admins** | Le staff officiel de Roblox (groupe 1200769, rangs 100 et plus) ou les admins de n'importe quel groupe, avec leur statut. Alerte si un admin se trouve sur ton serveur. |
| **Optimisation** | Analyse du PC (CPU, GPU, VRAM, RAM, écran) avec un score sur 100, optimisation automatique, 4 niveaux comparables (Performance max, Équilibré, Qualité, Beauté ultra), éditeur de FastFlags dans Réglages avancés (réglages simples + édition libre, import/export JSON, flags autorisés par Roblox), GPU haute performance, optimisations plein écran, priorité haute, nettoyage du cache. |
| **Shaders** | *Indisponible pour l'instant.* Un interrupteur : ReShade et SweetFX téléchargés depuis leurs sources officielles, 5 styles fournis (Naturel+, Vibrant, Cinématique, Réaliste HDR, Rêve pastel), réapplication automatique après chaque mise à jour de Roblox. |
| **Paramètres** | Pseudo Roblox, ouverture des jeux de roblox.com avec BloxPlus, couleur du launcher, multi-instance, mods, région du serveur à la connexion, overlay du temps de jeu, notifications, mode de jeu. |

<p>
  <img src="docs/games.png" width="49%" alt="Jeux">
  <img src="docs/admins.png" width="49%" alt="Admins">
  <img src="docs/optimize.png" width="49%" alt="Optimisation">
  <img src="docs/shaders.png" width="49%" alt="Shaders">
</p>

## Télécharger

Installateur et version portable : [dernière release](https://github.com/bibouze/bloxplus-launcher/releases/latest). Les bêtas (par exemple 1.1.0-beta.3) sont dans [Releases](https://github.com/bibouze/bloxplus-launcher/releases).

## Compatibilité

| Plateforme | Comment Roblox est installé | Statut | Limites |
| --- | --- | --- | --- |
| Windows 11 | BloxPlus installe et met à jour Roblox | vérifié ici | Aucune connue |
| Windows 10 | BloxPlus installe et met à jour Roblox | non vérifié | Comme Windows 11 |
| macOS | Client officiel, installé par le joueur | non vérifié | Pas de gardien, ni ReShade, ni registre. Le DMG n'est pas signé : ouvre-le avec clic droit › Ouvrir |
| Linux | Lancement par Sober (non officiel) | non vérifié | Pas de gardien, ni ReShade, ni registre |
| ChromeOS | Roblox par le Play Store seulement | non vérifié | BloxPlus ne s'y lance pas |

Le gardien, ReShade et le registre (`roblox://`) ne fonctionnent que sous Windows.

### English

| Platform | How Roblox is installed | Status | Limits |
| --- | --- | --- | --- |
| Windows 11 | BloxPlus installs and updates Roblox | verified here | None known |
| Windows 10 | BloxPlus installs and updates Roblox | not verified | Same as Windows 11 |
| macOS | Official client, installed by the player | not verified | No guard, ReShade or registry. The DMG is not signed: right-click › Open it |
| Linux | Launched through Sober (unofficial) | not verified | No guard, ReShade or registry |
| ChromeOS | Roblox from the Play Store only | not verified | BloxPlus does not launch there |

The guard, ReShade and the registry (`roblox://`) only work on Windows.

## Installation depuis les sources

Il faut [Node.js](https://nodejs.org) 20 ou plus récent.

```bash
git clone https://github.com/bibouze/bloxplus-launcher.git
cd bloxplus-launcher
npm install
npm start
```

Pour fabriquer un installateur `.exe` (dossier `dist/`) :

```bash
npm run dist
```

Les installateurs sont aussi construits automatiquement par GitHub Actions quand une version est publiée (tag `v*`).

## Comment ça marche

- **Lancement** : BloxPlus écrit tes FastFlags dans `ClientSettings/ClientAppSettings.json`, copie tes mods et ReShade dans le dossier de version de Roblox, puis démarre `RobloxPlayerBeta.exe` (avec un lien `roblox://experiences/start?...` pour rejoindre un jeu ou un serveur précis).
- **Premier démarrage** : les FastFlags déjà présents dans Roblox sont importés, rien n'est perdu.
- **Limite d'images/s** : au choix de 60 à 240, ou sans limite (Roblox ne garantit rien au-delà de 240), remise avant chaque partie.
- **Optimisation** : les niveaux modifient la qualité graphique et la limite d'images/s dans `GlobalBasicSettings_13.xml` (seulement quand Roblox est fermé, une sauvegarde `.bloxplus.bak` est faite) et les FastFlags de la liste autorisée par Roblox.
- **Multi-instance** : BloxPlus garde le verrou `ROBLOX_singletonMutex`.
- **Temps de jeu et région** : BloxPlus lit les logs de Roblox pour savoir dans quel jeu et sur quel serveur tu es. La ville du serveur est demandée à ipinfo.io uniquement si tu actives l'option.
- **Données publiques uniquement** : amis, admins, jeux et serveurs viennent des API publiques de Roblox. Aucun mot de passe ni cookie n'est demandé.

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md).

## Limites connues

- Depuis septembre 2025, Roblox ignore les FastFlags qui ne sont pas sur sa liste autorisée. L'éditeur les signale.
- Roblox ne publie plus la date de dernière connexion : BloxPlus la mémorise lui-même quand il voit un ami en ligne.
- Le statut en ligne des amis et des admins dépend de leurs paramètres de confidentialité.
- ReShade est un outil tiers que Roblox ne garantit pas. Utilise-le à tes risques.

## Structure

```
src/main/main.js   processus principal (fenêtre, lancement, surveillance)
src/main/preload.js pont sécurisé vers la page
src/main/lib/     Roblox, FastFlags, mods, shaders, optimisation, suivi des sessions
src/renderer/    interface (HTML, CSS, une vue par onglet)
src/overlay/     pastille du temps de jeu
presets/reshade/   styles de shaders
```

`npm run capture` enregistre une capture de chaque onglet dans `captures/`.

---

BloxPlus n'est pas affilié à Roblox Corporation.
