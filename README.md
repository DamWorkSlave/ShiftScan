# ShiftScan

ShiftScan transforme un planning mensuel collectif en calendrier personnel. L’application fonctionne en thaï par défaut, propose une interface anglaise et utilise les horaires d’Asie/Bangkok. Elle est gratuite et s’utilise sans compte. L’hébergement ne sert que des fichiers statiques.

## Démarrer en local

Prérequis de compilation : Node.js 24 et la commande `tar`. La première compilation télécharge cinq archives publiques et vérifie leurs empreintes SHA-512. Les compilations suivantes réutilisent les archives locales. Le navigateur charge les ressources OCR et PDF depuis le même site.

```sh
node scripts/build.mjs
node scripts/serve.mjs
```

Ouvrir [ShiftScan sur localhost](http://127.0.0.1:4173/). L’application utilise HTTPS en production. La compilation produit le dossier autonome `dist/`.

## Utiliser ShiftScan

1. Dans **Paramètres**, saisir le matricule tel qu’il apparaît sur le planning, avec les éventuels zéros initiaux. Renseigner le service pour personnaliser les titres exportés. Vérifier les codes, couleurs, catégories et pauses. Les cinq codes initiaux reprennent les horaires de la légende de référence. Les pauses démarrent à zéro et restent à configurer selon le service.
2. Dans **Scanner**, prendre une photo ou importer une image ou un PDF. Pour un PDF à plusieurs pages, afficher la page du planning. Saisir le mois et l’année si la reconnaissance de l’en-tête échoue. L’année thaïe 2569 correspond à 2026.
3. Sélectionner **Analyser**. PDF.js lit en priorité le texte positionné des PDF numériques. Pour les images et PDF scannés, l’application améliore le contraste et cherche les colonnes des jours, le matricule et le marqueur OT. Si l’analyse automatique échoue, choisir **Find my row on the photo** (**ค้นหาแถวของฉันในรูป**). Selon les bordures détectées, l’application demande de toucher une cellule de la rangée ou les centres du premier et du dernier jour. Il est également possible de zoomer et de choisir **Sélectionner la ligne** pour délimiter quatre coins dans l’ordre haut gauche, haut droit, bas droit, bas gauche. La sélection OT est indépendante. L’option pour les heures décimales doit correspondre à la légende du document.
4. Comparer les jours et les heures avec la source. Les cas incertains passent en tête du tableau. Après la lecture d’une rangée, l’écran de correction d’une journée affiche la cellule recadrée de la photo. Choisir un code, saisir des heures, confirmer un repos ou remettre la journée à l’état non renseigné. Une case vide reste non renseignée. Cocher la confirmation et enregistrer. L’entrée manuelle complète se trouve aussi dans **Scanner**. Le calendrier permet de confirmer ou de modifier une journée directement.
5. Ouvrir un mois dans **Historique** pour le revoir, le corriger, le réexporter ou le supprimer. Les statistiques distinguent l’amplitude, le temps net après les pauses configurées et les heures supplémentaires renseignées. Elles servent au suivi du planning.

### Apple Calendar

Depuis le calendrier, sélectionner **Exporter le calendrier** pour le mois ou ouvrir une journée pour exporter son service. Télécharger le fichier `.ics` ou utiliser le partage natif quand le navigateur le propose.

Sur iPhone, ouvrir le fichier en pièce jointe dans Mail et choisir **Tout ajouter** si l’option apparaît. On peut aussi l’importer dans Calendrier sur Mac via **Fichier → Importer**, choisir un calendrier iCloud et le synchroniser avec l’iPhone. L’affichage dans Calendrier dépend du fuseau configuré dans l’app Calendrier. Les heures du fichier sont définies en `Asia/Bangkok`. [Importer une pièce jointe dans Mail](https://support.apple.com/en-euro/guide/iphone/ipha0d932e96/27/ios/27)

Les identifiants sont stables par profil local et par date, y compris après restauration d’une sauvegarde. La réimportation peut créer des doublons et les modifications dans ShiftScan restent locales. Vérifier les événements déjà importés avant de réimporter. [Importer dans Calendrier sur Mac](https://support.apple.com/en-ca/guide/calendar/icl1023/mac)

### Installer sur iPhone et utiliser hors ligne

Dans Safari, ouvrir le site HTTPS. Choisir **Partager → Sur l’écran d’accueil**, activer **Ouvrir comme app web** si l’option apparaît, puis toucher **Ajouter**. Ouvrir ShiftScan depuis cette icône avec une connexion et attendre l’indication de disponibilité hors ligne. Le premier cache inclut le moteur OCR, les modèles thaï et anglais, PDF.js et les ressources PWA. Si iOS purge le cache, ouvrir l’app en ligne pour le reconstituer. [Guide Apple](https://support.apple.com/en-my/guide/iphone/iphea86e5236/27/ios/27)

### Données locales

Le navigateur ouvre et analyse les documents en mémoire. Seuls le profil et les plannings confirmés sont enregistrés dans IndexedDB, dans le contexte du navigateur ou de la PWA installée. Les modèles OCR sont préchargés dans le cache statique du service worker. Pour effacer le profil et les plannings, ouvrir **Paramètres → Effacer les données locales**. Sauvegarder au préalable si ces données doivent être conservées. Les sauvegardes JSON et les fichiers ICS exportés peuvent contenir des informations personnelles. Les conserver dans un emplacement approprié.

## Déploiement GitHub Pages

1. Publier les sources sur la branche `main` d’un dépôt GitHub. Garder les documents réels et les sauvegardes personnelles hors du dépôt.
2. Dans **Settings → Pages**, sélectionner **GitHub Actions** comme source. Lancer **ShiftScan Pages** dans **Actions** si le premier push a précédé l’activation de Pages.
3. Ouvrir l’URL affichée dans le job `deploy`. Tous les chemins du site sont relatifs pour fonctionner à la racine d’un domaine ou sous `/nom-du-depot/`.

Les mises à jour se déploient après les tests à chaque push vers `main`. Le service worker identifie chaque compilation par une empreinte et prépare le nouveau cache avant activation. Enregistrer toute saisie en cours puis utiliser le bouton de rechargement quand il apparaît. [Documentation GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## Tests

```sh
npm test
npm run build
npm install --no-save --package-lock=false playwright-core@1.56.1
npx playwright-core install chromium
npm run test:browser
```

Les tests unitaires couvrent la conversion d’année, les longueurs de mois, l’association des dates au matricule, les cellules incertaines, l’OT, les durées, les pauses, les sauvegardes et l’ICS. Le test Playwright utilise un préfixe GitHub Pages, un écran mobile simulé et des données fictives. Il coupe le réseau après l’installation du cache et vérifie le PDF, l’image, IndexedDB, l’export, la restauration et l’absence de requête de traitement externe. Avec un Chromium existant, définir `SHIFTSCAN_BROWSER` avec le chemin de son exécutable. Pour tester Safari physique, utiliser l’URL HTTPS, vérifier la capture photo, l’installation, l’ouverture hors ligne et le parcours d’import ICS.

## Dépannage

| Symptôme | Action |
|---|---|
| Mois illisible | Sélectionner le mois et saisir l’année dans le scanner, puis relancer l’analyse. |
| Matricule introuvable | Vérifier le matricule et la page, redresser le tableau ou sélectionner la ligne des jours manuellement. |
| Photo inclinée, ombrée ou manuscrite | Reprendre la photo de face, ajuster les coins et vérifier les résultats. Utiliser la saisie manuelle pour les annotations difficiles à lire. |
| Colonnes irrégulières | Après redressement, essayer la détection automatique des en-têtes puis corriger les dates dans la revue. La zone manuelle suppose des colonnes de largeur comparable. |
| Plusieurs pages dans un PDF | Choisir la page qui contient la ligne et les dates du mois. Analyser et vérifier une page à la fois. |
| OT ambigu | Vérifier la légende. Activer les heures décimales seulement si elle le précise. Reporter en minutes les heures confirmées. |
| Aucun événement exporté | Confirmer au moins un service avec des heures valides. Les repos et les jours non renseignés ne sont pas exportés. |
| L’app se charge mais l’OCR échoue hors ligne | Revenir en ligne et attendre l’indication hors ligne sur l’écran principal. Vérifier ensuite que la compilation a fourni les ressources `vendor/`. |

L’OCR privilégie les tableaux imprimés et numériques. Vérifier le rattachement aux dates, surtout après recadrage, en présence de cellules fusionnées ou si l’en-tête est partiellement masqué. La détection automatique du tableau suppose des traits visibles. Le redressement manuel à quatre coins couvre les cas où cette détection échoue.

## Structure et licences

Les modules ESM dans `src/` séparent la vue, les formulaires, la reconnaissance documentaire, le stockage et l’export. Le projet est sous licence MIT. Les ressources distribuées dans `dist/vendor/` proviennent de Tesseract.js, Tesseract.js-core et PDF.js, avec leurs avis de licence dans `dist/vendor/licenses/`. Les modèles linguistiques proviennent des données Tesseract sous licence Apache 2.0. [Tesseract.js](https://github.com/naptha/tesseract.js) · [PDF.js](https://github.com/mozilla/pdf.js) · [Tessdata](https://github.com/tesseract-ocr/tessdata_best)
