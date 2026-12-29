# ShiftScan

Application web progressive (PWA) qui convertit le planning mensuel du service des consultations externes (OPD) en calendrier personnel, puis l'exporte vers Apple Calendar (.ics).

- Gratuite, sans compte, sans serveur, sans API payante, sans statistiques ni publicité.
- **Tout le traitement se fait sur l'appareil** : photos, PDF et texte reconnu ne quittent jamais le téléphone. La politique de sécurité de la page (`connect-src 'self'`) empêche d'ailleurs toute connexion vers un autre site.
- Interface en thaï (par défaut) et en anglais, thèmes clair, sombre et automatique.
- Fonctionne hors ligne après la première visite (moteur OCR et données de langue embarqués, environ 18 Mo).

## Comment fonctionne la reconnaissance

L'OCR appliqué à la photo entière ne marche pas sur ce type de planning : les cases font une vingtaine de pixels et les codes « 7t », « 8a »… sont trop courts pour Tesseract. ShiftScan procède autrement :

1. **Coins du tableau** : détectés automatiquement (la grille est le plus grand ensemble de traits connectés), puis ajustables au doigt.
2. **Redressement** de la perspective (homographie).
3. **Détection de la grille** : lignes verticales sur toute la hauteur, lignes horizontales colonne par colonne, ce qui tolère une feuille pliée ou bombée.
4. **Colonnes des jours** : la suite de colonnes de même largeur qui correspond au nombre de jours du mois, vérifiée en lisant les numéros de l'en-tête.
5. **Mois et année** : lus dans le titre en thaï (ex. « ธันวาคม 2569 » → décembre 2026).
6. **Matricule** : recherche **exacte** dans la colonne de gauche. Si l'OCR ne lit qu'un matricule à un chiffre près, l'application ne le prend pas automatiquement (les matricules de collègues diffèrent souvent d'un seul chiffre) : elle surligne la ligne et demande confirmation. Si rien n'est trouvé, l'utilisatrice touche sa ligne sur l'image.
7. **Ligne réelle / ligne OT** : l'étiquette « จริง » est lue en thaï, « OT » en anglais (l'ordre varie selon les employés).
8. **Lecture des cases** : chaque case est comparée à des modèles de formes (codes dessinés dans plusieurs polices, puis formes apprises sur le document lui-même et sur les validations précédentes). Tesseract sert de second avis pour les cas douteux.
9. **Validation** : les cases incertaines sont affichées en premier, avec la miniature de la case d'origine. Une case vide n'est **jamais** considérée automatiquement comme un jour de repos : il faut le confirmer (bouton « marquer les cases vides comme repos »).

Présentations acceptées : colonnes de jours régulières ou de largeurs inégales (le jour 1 est alors déduit des numéros imprimés).

- **X** : jour de repos explicite. Une case vide reste « non renseignée ».
- **Code encadré** : service OT, enregistré comme heures supplémentaires et non comme service normal.
- **`ot3.5` dans la ligne OT** : 3,5 h du service du jour comptées en heures supplémentaires, sans créer un second service.
- **`supply` dans la ligne OT** : conservé comme note, sans effet sur les heures.

Pour un **PDF numérique**, le texte et ses coordonnées sont lus directement, sans OCR. Un PDF scanné est rendu en image puis passe par le processus ci-dessus.

Résultat mesuré sur la photo de référence (1024 px, compressée, feuille pliée) : pour la ligne imprimée testée, 21 cases sur 21 correctes, dont 1 signalée « à vérifier ». La ligne manuscrite est entièrement signalée comme incertaine, ce qui est le comportement voulu.

## Structure

```text
ShiftScan/
├── index.html              Coquille de l'application + CSP
├── manifest.json           Manifeste PWA
├── sw.js                   Service worker (cache hors ligne)
├── css/main.css            Styles, thèmes, responsive, safe areas iPhone
├── js/
│   ├── app.js              État, navigation, Calendrier, Historique, Paramètres
│   ├── scanner.js          Onglet Scanner : import, coins, analyse, validation
│   ├── image-processing.js Redressement, seuillage, détection de grille
│   ├── glyph-classifier.js Reconnaissance des codes par comparaison de formes
│   ├── gray-matcher.js   Seconde lecture en niveaux de gris (petits caractères, mentions OT)
│   ├── schedule-parser.js  Pipeline image / PDF → cases de l'employée
│   ├── ocr.js              Tesseract.js local
│   ├── pdf-parser.js       PDF.js local
│   ├── schedule.js         Modèle de planning, statistiques
│   ├── codes.js            Codes horaires, correspondance OCR
│   ├── dates.js            Calendrier bouddhiste, Asia/Bangkok
│   ├── ics-export.js       Génération iCalendar
│   ├── storage.js          IndexedDB, sauvegarde / restauration
│   └── i18n.js             Traductions
├── locales/th.json, en.json
├── assets/icons/           Logo (SVG + PNG)
├── assets/vendor/          Tesseract.js 7, cœur WASM, données eng/tha, PDF.js
├── tests/                  Tests dans le navigateur (données fictives)
└── tools/serve.py          Serveur local sans cache
```

Pas de framework ni d'étape de build : des modules JavaScript natifs, servis tels quels. C'est plus léger et plus simple à maintenir sur GitHub Pages.

## Lancer en local

Python 3 suffit :

```powershell
python tools/serve.py . 8766
```

Ouvrir ensuite http://127.0.0.1:8766/. Ouvrir le fichier `index.html` directement (file://) ne fonctionne pas : il faut un serveur.

Tests : http://127.0.0.1:8766/tests/ (26 tests, dont un test complet du pipeline image sur un planning fictif dessiné).

## Déployer sur GitHub Pages

1. Créer un dépôt GitHub (public ou privé selon l'offre) et y pousser le contenu du dossier `ShiftScan`.
2. Dans *Settings → Pages*, choisir **Source : GitHub Actions**.
3. Le workflow `.github/workflows/pages.yml` publie l'application à chaque push sur `main`. Il ne copie que les fichiers de l'app, pas les tests ni les outils.

Tous les chemins sont relatifs : l'application fonctionne aussi dans un sous-dossier (`https://utilisateur.github.io/ShiftScan/`).

**Ne jamais committer de vrai planning** : le `.gitignore` exclut les images, les PDF et le dossier `_private/`.

## Mettre à jour l'application

1. Modifier le code.
2. Incrémenter `VERSION` dans `sw.js` (et dans `js/app.js`) : c'est ce qui force les téléphones à télécharger la nouvelle version.
3. Si un fichier est ajouté, l'ajouter à la liste `ASSETS` de `sw.js`.
4. Pousser sur `main`. Au lancement suivant, l'app signale qu'une mise à jour est prête ; il suffit de la rouvrir.

## Installation sur iPhone

Safari → bouton **Partager** → **Sur l'écran d'accueil**. Ouvrir l'app une première fois en ligne pour que tout soit mis en cache.

## Import dans Apple Calendar

Calendrier → **Exporter le mois**. Sur iPhone, la feuille de partage s'ouvre : choisir **Calendrier**, puis **Tout ajouter**. Sinon, le fichier `.ics` est téléchargé ; il suffit de l'ouvrir.

Limites réelles :
- Une PWA ne peut pas écrire directement dans Apple Calendar ni modifier des événements déjà importés.
- Chaque événement a un identifiant stable (même jour + même ligne = même UID) et un numéro de version, mais Apple Calendar peut quand même créer des doublons lors d'une réimportation. Pour corriger un mois déjà importé, supprimer d'abord les anciens événements (ou les importer dans un calendrier dédié « ShiftScan » qu'on vide avant de réimporter).

## Paramètres

- Profil : nom, **matricule** (référence principale pour trouver la ligne), service.
- Codes horaires : ajout, suppression, horaires, pause, couleur, type (normal, long, autre, repos). Les pauses valent 0 par défaut, car le document ne les indique pas : à régler pour obtenir les heures travaillées.
- Préfixe du titre des événements (« OPD - 8a » par défaut).
- Sauvegarde / restauration (fichier JSON), effacement complet, oubli des formes apprises.

## Statistiques

Jours travaillés, repos confirmés, journées longues, journées non renseignées, cases à vérifier, amplitude de présence, heures travaillées (amplitude moins les pauses configurées) et heures supplémentaires. Les heures supplémentaires ne sont comptées qu'à partir des lignes OT, des codes encadrés et des mentions `otN`, jamais déduites de la durée d'une journée.

## Résolution de problèmes

| Problème | Solution |
|---|---|
| « Grille introuvable » | Photo plus nette, feuille à plat, bonne lumière, tableau entier dans le cadre. Ajuster les 4 coins sur les coins du tableau, sans la ligne « เช้า » du bas. |
| Matricule introuvable | Vérifier le matricule dans les paramètres. Sinon, toucher sa ligne sur l'image : l'analyse continue. |
| Beaucoup de cases incertaines | Photo plus proche et plus nette (l'iPhone en pleine résolution donne de bien meilleurs résultats qu'une image compressée par une messagerie). Les corrections validées améliorent les scans suivants. |
| Mauvais mois | Décocher « détecter le mois » dans l'onglet Scanner et choisir le mois à la main. |
| L'app ne se met pas à jour | Fermer complètement l'app (balayer) et la rouvrir. En dernier recours : Réglages iOS → Safari → Avancé → Données de sites → supprimer le site (exporter une sauvegarde avant). |
| Doublons dans le calendrier | Voir « Import dans Apple Calendar » ci-dessus. |

## Limitations connues

- L'écriture manuscrite n'est pas reconnue (volontairement, pour la V1) : ces cases sont signalées et se corrigent à la main.
- Le fonctionnement hors ligne et l'installation n'ont pas pu être testés dans l'environnement de développement (le navigateur intégré bloque les service workers) : à vérifier sur un vrai iPhone.
- Le parcours « PDF numérique » est testé sur un PDF fictif ; il faudra le confirmer sur un vrai PDF de l'hôpital dès qu'il sera disponible.
- Premier scan un peu plus long (chargement du moteur OCR).

## Licence

MIT pour le code de ShiftScan. Tesseract.js et PDF.js sont sous licence Apache 2.0 (voir `assets/vendor`).
