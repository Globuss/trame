# Le design de Trame

Un carnet d’analyse doit permettre de répondre à deux questions. Que montre ce résultat ? Comment a-t-il été obtenu ? Dans Trame, la position du résultat, sa légende et ses unités servent de repères lorsqu’on change de vue.

- En **Édition**, on doit pouvoir identifier une source, lire sa requête et vérifier le résultat juste en dessous. Le sommaire reprend les noms des cellules, accompagnés d’une icône de type.
- En **Lecture**, on suit le raisonnement par les notes, les tableaux et les graphiques. En **Application**, on règle les paramètres avant de consulter les résultats. On peut lire le montant de référence à côté de la variation sans survoler une courbe.

Le T de Trame évoque un ruban plié. Sur la couverture du carnet, un paysage de fines courbes bleues fait écho au tracé du graphique. Le cobalt guide les actions, le blanc laisse respirer le document et les chiffres tabulaires facilitent les comparaisons.

## Ce qui a guidé les choix

| Observation | Choix pour Trame | Comment le vérifier |
| --- | --- | --- |
| [Hex](https://learn.hex.tech/docs/explore-data/notebook-view/develop-your-notebook) permet de retrouver les cellules depuis un plan et leurs données depuis un explorateur. | Le sommaire suit l’ordre des cellules. Variables ouvre directement les tableaux, valeurs et fonctions. | À 1280 × 720, les cinq cellules du premier carnet doivent être visibles sans faire défiler le sommaire. |
| [marimo](https://docs.marimo.io/guides/apps/) masque par défaut le code dans une application. | Le choix de vue est explicite. L’application montre les entrées, les fichiers et les résultats. On retrouve le même carnet en Édition. | Dans Suivi des livraisons, changer le seuil puis actualiser sans ouvrir l’éditeur. Revenir au code sans perdre le résultat. |
| [Nielsen Norman Group](https://www.nngroup.com/articles/progressive-disclosure/) recommande de réserver un second niveau aux fonctions plus rares. | Lancer, changer de vue, explorer et partager restent accessibles au premier niveau. Les réglages, la comparaison et les opérations sur les cellules sont regroupés par contexte. | Accéder aux mêmes actions au clavier, à la souris et sur écran tactile, y compris lorsque la place manque pour un libellé. |
| [Carbon](https://www.carbondesignsystem.com/building-blocks/foundations/motion/overview) recommande des mouvements discrets pour les tâches répétées. Le [W3C](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) décrit la désactivation des mouvements non essentiels. | Entrée courte, sortie encore plus rapide, pas de rebond. Le mode de mouvement réduit du système est prioritaire. | Les éléments fermés ne doivent plus recevoir de clic ni de focus. Une frappe dans l’éditeur ne doit pas relancer l’animation de la cellule. |

Ces références orientent la conception. Pour tester la compréhension avec des personnes qui découvrent le produit, proposer deux tâches sans indiquer le chemin. Demander de repérer les commandes en retard puis d’expliquer d’où vient un montant. Noter la première action, les retours en arrière, les demandes d’aide et la justesse du résultat.

## Composition

- La navigation sur fond clair regroupe recherche, création, import et sommaire. « Carnets » et « Sommaire » se replient et défilent indépendamment. Cliquer sur la couverture ouvre le choix de couleur. Le menu du carnet propose le même choix et permet de modifier le titre dans la liste. Le pied donne accès à l’environnement, au journal, aux informations de confidentialité et au guide rapide.
- Le bandeau supérieur donne accès aux vues et aux actions principales. En édition et en lecture, Annuler et Rétablir restent visibles à côté des vues. Le titre se modifie sur la feuille. Entrée ou la sortie du champ valide le nom et Échap conserve le titre initial. Le bouton d’exécution bleu conserve sa place pendant le calcul.
- La feuille mesure au plus 1 088 px. Le titre et la première note laissent de la place à l’illustration. Sous 720 px de largeur disponible et en mode Application, la couverture disparaît. Les numéros en marge, visibles au survol ou au focus, indiquent la position des cellules.
- Pour le code, une barre de 44 px présente le lancement, le type, le nom réutilisable, l’état et le menu au-dessus de l’éditeur. Pour un tableau ou un graphique prêt à lire, une seule ligne regroupe le titre et les choix de représentation. En édition, le titre ouvre les réglages et le menu de la cellule donne accès aux versions et aux dépendances.
- Les panneaux de provenance, d’activité, de recherche, de comparaison, de versions, de calcul et d’assistance partagent un emplacement à droite. Le titre et les commandes de retour restent au-dessus de la zone défilante. « Retour aux variables » reprend le filtre, la position et le focus dans la liste.

## Modification et retour

- Ouvrir les réglages sous la barre de la cellule. Le formulaire montre le nom, les entrées et les options pertinentes pour ce type. Annuler ou Échap ferme les réglages et rend le focus au bouton de départ.
- Dans un tableau modifiable, ancrer la saisie à la case choisie. Rappeler la colonne et la ligne du tableau d’origine, même après un tri.
- Utiliser une confirmation pour les suppressions et les transferts qui demandent un accord. Dans les menus, le pictogramme de suppression et son texte partagent la couleur destructive.
- Pour les erreurs d’import, afficher le motif à proximité du sélecteur jusqu’à un nouvel essai. Les notifications sur la feuille combinent une icône, une couleur d’état, un message et une fermeture accessible au clavier.
- Les raccourcis d’annulation et de rétablissement du carnet laissent la priorité aux champs de saisie et à l’éditeur de code.

## Écriture et vues

- Dans un nouveau carnet, proposer trois points de départ sous la première note vide. On peut importer un fichier, écrire une requête SQL ou ajouter un paramètre. Le bouton « Ajouter » ouvre la saisie et sa flèche donne accès à la liste des types. Sur une feuille étroite, le bouton « + » ouvre directement cette liste. La commande `/` retrouve les actions au clavier.
- Les références `@` proposent uniquement des sources compatibles avec le graphe. Le texte de la note reflète la valeur courante ou signale le calcul nécessaire. Les contrôles de saisie gardent un libellé visible, y compris dans la vue Application.
- Les trois vues Édition, Lecture et Application sont affichées côte à côte à partir de 1 080 px. Sur écran plus étroit, le bouton de la vue courante ouvre le choix. La vue Application donne la priorité aux paramètres, aux fichiers et aux résultats. Le bouton principal affiche « Actualiser » en mode reproductible. Les anciennes sorties périmées disparaissent des vues de consultation.
- La poignée de déplacement apparaît en marge au survol. Les options « Monter » et « Descendre » restent disponibles au clavier et sur écran tactile.
- En édition, le dépôt d’un fichier dessine un cadre sur toute la partie visible de la feuille. La consigne reste centrée pendant le défilement. Le dossier reprend les courbes de la couverture et contient un tableau et un graphique. Dans la fenêtre d’import, toute la carte ouvre le sélecteur au clavier ou au toucher. Le collage et la liaison d’un CSV restent des actions distinctes.
- Entre deux cellules, centrer un bouton rond de 30 px dans un intervalle de 32 px. Afficher le repère au survol et au focus, garder le bouton visible sur écran tactile.
- La barre des notes propose des commandes de mise en forme au clavier et à la souris. L’aperçu partage le rendu de la note en lecture.
- La vue Application regroupe les champs et fichiers avant les résultats. Son export propose explicitement l’inclusion des données intégrées. Le rapport imprimable permet une sélection de sections.

## Couleurs

Les variables Tailwind définies dans [style.css](./apps/web/src/style.css) et les composants [shadcn/ui](./apps/web/src/components/ui) servent de référence. Le fichier CSS contient les imports, les tokens et les styles de base appliqués par Tailwind. Composer les vues avec les utilitaires Tailwind et les [styles partagés](./apps/web/src/components/ui/notebook.ts). Les graphiques SVG et CodeMirror emploient ces mêmes variables de couleur.

| Usage | Valeur | Règle |
| --- | --- | --- |
| Navigation et repère actif | `#F8F9FC` et `#2549D7` | Carnets, sommaire et accès aux outils |
| Feuille et éditeur | `#FFFFFF` et `#FAFBFE` | Surface de lecture et fond du code |
| Action et sélection | `#294DE2` et `#EDF1FF` | Exécution, vue active et commandes sélectionnées |
| Titres et texte | `#151724` et `#262939` | Résultats, libellés et notes |
| Gris secondaire | `#61677B` | Aide et métadonnées |
| Trait et focus | `#E4E6ED` et `#435FF1` | Séparation, puis repérage au clavier |
| Ambre et carmin | `#955409` et `#BF304C` | Calcul périmé, erreur ou suppression |
| Séries | `#335AFF` et `#D76435` | Courbe continue sur fond dégradé et comparaison en pointillés ou barres groupées |
| Variation | `#097850` et `#B22647` | Le signe et la flèche précisent le sens de la variation |

Le [test de contraste](./apps/web/src/components/ui/contrast.test.ts) vérifie les couples de tokens pour le texte courant, le code et les commandes principales. Le seuil retenu pour le [texte courant](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) est de 4,5 pour 1. Les éléments graphiques et le focus visent au moins 3 pour 1. Le nombre, la légende et le tracé restent lisibles ensemble.

Une bulle de conversation identifie l’assistant. Les icônes de type aident à faire correspondre le sommaire et les cellules. Conserver le nom du langage ou le libellé de l’action à côté de la couleur ou comme nom accessible du contrôle.

## Survol et navigation au clavier

- Aucun texte interactif ne se souligne, y compris au survol. Éviter aussi les pointillés sous les valeurs.
- Un fond léger délimite la zone active. L’icône apparaît dans un espace réservé, sans décaler le texte. Les transitions de couleur et d’opacité restent brèves.
- Le type et le nom de cellule forment une seule commande de réglage. Le crayon signale une valeur modifiable. Le pied de cellule indique « Calculé à partir de » ou « Utilisé par ». Le panneau Dépendances distingue entrées, cellule sélectionnée et cellules utilisatrices.
- Dans le Markdown, les liens externes conservent une flèche oblique et annoncent le nouvel onglet aux lecteurs d’écran.
- Au clavier, le contour de focus s’ajoute au retour visuel du survol. Sur écran tactile, les boutons restent utilisables au premier appui.

## Typographie et rythme

| Élément | Famille et taille |
| --- | --- |
| Titre de page | DM Sans, 28 à 42 px, graisse 680 |
| Paragraphes | DM Sans, 15,5 px, interligne 1,625 |
| Valeur principale | DM Sans, 30 à 38 px, graisse 600, chiffres tabulaires |
| Interface | DM Sans, 14 px pour les commandes, 13 px pour les cellules, 12 px pour les légendes |
| Code et identifiants | JetBrains Mono, 12 à 13 px |

Les deux polices sont locales. Utiliser des pas de 4 à 8 px pour les commandes, de 16 à 24 px pour la page et les graphiques. Les rayons sont de 7 à 10 px sur les contrôles et de 14 px sur les cellules. Les ombres les plus visibles sont réservées aux éléments superposés.

## Lire et comparer les résultats

- Aligner les colonnes numériques et leurs titres à droite. Afficher les nombres au format français sans imposer un arrondi à trois décimales. Distinguer une valeur absente, une chaîne vide et zéro. Conserver les zéros initiaux des identifiants textuels.
- Dans les tableaux du carnet, dans l’application et dans le rapport imprimable, `ca_2026` devient « CA 2026 » et `hausse_pct` devient « Hausse (%) ». Le suffixe change le libellé uniquement. Si deux colonnes portent alors le même titre, conserver tous les noms d’origine. Garder les clés exactes pour l’édition des données, le SQL et le CSV.
- Trier sur la valeur d’origine. Vérifier ce comportement dans le carnet de ventes en triant le chiffre d’affaires 2026 du plus grand au plus petit. Sélectionner les 49 600 € de décembre doit ouvrir la ligne 12 et la valeur éditable `49600`.
- Préciser le calcul de l’indicateur et l’unité. Afficher la base de comparaison même quand elle vaut zéro. Dans ce cas, omettre la variation en pourcentage. La flèche exprime le sens de la variation, sans jugement sur sa valeur métier.
- À partir de 610 px de largeur de tracé, inscrire la dernière valeur en bout de courbe si deux observations au moins sont présentes et si les libellés tiennent sans se chevaucher. Garder les valeurs accessibles au clavier et dans le tableau.

## Mouvement et langage

Les durées sont des choix propres à Trame. Les utilitaires Tailwind et tw-animate-css utilisent la courbe `ease-paper` à l’entrée. Les dialogues et menus ont une sortie accélérée. Radix conserve les contenus le temps de fermer la surface.

| Interaction | Entrée | Sortie |
| --- | --- | --- |
| Infobulle | 140 ms | 100 ms |
| Menu | 160 ms | 110 ms |
| Dialogue | 180 ms | 130 ms |
| Panneau de détails | 200 ms | 150 ms pour le contenu, 200 ms pour la feuille |
| Repli de cellule | 200 ms | 200 ms |

Réserver les séparations graphiques aux espaces, à l’alignement et aux filets. Dans les libellés, écrire une phrase naturelle, une plage avec « à » ou une précision entre parenthèses. Ne jamais modifier pour cette raison le contenu d’un carnet ou d’un fichier de l’utilisateur.

## États et mots

| État | Indication et action |
| --- | --- |
| Sans résultat | Expliquer comment lancer le calcul ou fournir la source manquante. |
| En cours | Permettre l’arrêt depuis la cellule et le bandeau principal. |
| À jour | Afficher la sortie. Réserver la coche et la durée aux cellules de code. |
| À relancer | Identifier les sorties touchées. Suspendre l’affichage du tracé jusqu’au recalcul. |
| En erreur | Montrer le diagnostic localement et interrompre les calculs suivants. |
| Données privées | Préciser le contenu transmis et la destination avant une demande au fournisseur. |
| Proposition IA | Présenter le texte modifiable et laisser le lancement à l’utilisateur. |

Employer les verbes « Importer », « Exécuter », « Remplacer » et « Exporter ». Préciser le lieu de conservation avant d’enregistrer une version. Les versions locales sont conservées en clair dans ce navigateur. Le modèle garde les paramètres, le code et les notes, y compris les informations que l’auteur y a inscrites.

## Du tableau à la provenance

Indiquer le moteur sur la cellule SQL. Le formulaire de requête et les réglages utilisent le même sélecteur. Quand une source Parquet est liée, sélectionner DuckDB et expliquer pourquoi SQLite est indisponible. Distinguer l’aperçu limité à 50 lignes du fichier interrogé. Proposer le graphique sur la sortie SQL pour éviter de présenter l’échantillon comme un total.

Dans le pied du tableau, regrouper les actions **Interroger en SQL** et **Graphique** avant la pagination et le téléchargement. Sur un petit écran, conserver le nom accessible complet quand le bouton est réduit à **SQL**. Le formulaire de requête montre les types détectés à la demande, le calcul choisi et son SQL. L’utilisateur choisit séparément de créer ou de créer et exécuter.

Pour ouvrir **Variables et fonctions**, cliquer sur la version dans l’en-tête du code ou sur **Versions** dans le menu d’un tableau ou d’un graphique. Le panneau présente les mêmes tableaux triables que le carnet. Distinguer visuellement un résultat historique, sa copie dans une nouvelle cellule et le résultat actif. Une fonction liée affiche sa signature en police monospace, le langage d’origine, la cellule et le numéro de version. La coche et la durée signalent la réussite du calcul.

## Petits écrans et accessibilité

Les largeurs de volet et de page sont indépendantes. Sous 1 180 px, le panneau de détails se superpose à la feuille. À 860 px, la navigation se replie. Les règles de conteneur adaptent l’entête des cellules, les graphiques et le code à la largeur effectivement disponible. Les tableaux défilent horizontalement dans leur propre cadre.

Viser des [cibles de 24 px au minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) dans les deux dimensions, avec davantage d’espace pour les commandes fréquentes. Les raccourcis complètent les boutons. Préserver les noms accessibles, le focus visible et le retour au clavier après fermeture d’un dialogue. Le rendu SVG possède une alternative tabulaire. Les animations respectent la préférence de réduction de mouvement. Pour chaque évolution, utiliser le [guide de vérification des interfaces](https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md) et contrôler au minimum la navigation au clavier, le rendu mobile, un titre long, une colonne large, le changement de source et les cas d’erreur.

## Réactivité du carnet

Une frappe dans l’éditeur SQL doit laisser les autres cellules, leur pagination et leur sélection en place. Conserver la même référence pour les cellules validées et leurs sorties inchangées. Éviter de décoder des tableaux pour afficher le sélecteur de versions. Dans le formulaire SQL, recalculer la liste des colonnes à partir de la seule version choisie.

Le test `node --import tsx tools/benchmark-edit.mjs` mesure le traitement de 60 éditions SQL après cinq éditions de chauffe dans un carnet de 500 cellules contenant quatre tableaux. Comparer les médianes et le 95e centile sur la même machine. Ce test exclut le rendu. Dans le navigateur, mesurer séparément l’intervalle entre images pendant la saisie et le défilement, sans interroger le DOM en boucle pendant le test. Comparer au budget de l’écran, soit environ 16,7 ms par image à 60 Hz.

## Sélection, import et commandes

Les champs de choix utilisent le composant commun Select et les tokens du carnet. Le chevron indique l’ouverture et une coche distingue la sélection du focus clavier. Au-delà de 40 choix, la liste propose la recherche et limite le nombre d’options montées. Les résumés dépliables conservent le clavier natif et utilisent le même chevron Lucide.

La commande « Importer un fichier » ouvre une zone de dépôt. « Choisir un fichier » reste disponible au clavier et au toucher. Le remplacement de données se distingue par son verbe et son icône. Garder l’information sur les transferts de données visible avant le choix du fichier.

Les libellés, les infobulles et les attributs accessibles des raccourcis proviennent de `lib/shortcuts.ts`. Réserver ⌘ K ou Ctrl + K aux commandes, y compris dans les notes. Ne pas intercepter une composition de texte ou les touches d’un menu ouvert. La palette recherche uniquement dans les noms et les actions, sans parcourir le contenu des cellules.

Dans une note, afficher directement la valeur quand un tableau n’a qu’une seule case. Pour une sélection explicite, montrer un aperçu avant insertion et numéroter les lignes à partir de 1. Le tri d’affichage ne doit pas modifier la valeur citée.

## Réactivité des calculs isolés

- Le carnet peut suggérer un environnement qui couvre tous les moteurs requis. L’utilisateur confirme le profil avant le premier envoi de code. Distinguer une connexion absente, une API incompatible, un serveur sans profil et une VM indisponible.
- Exécuter `TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --import tsx tools/benchmark-encode.mjs` pour mesurer la préparation HTTP de quatre tables de 20 000 lignes. Le test relève la durée totale et le plus grand intervalle entre deux passages du minuteur. Il exclut React, le réseau et Podman.
- Vérifier également le carnet **Simulation Rust** dans le navigateur, en version de production. Mesurer les intervalles entre images pendant un premier calcul, après modification du stock et lors d’une relance. Vérifier l’arrêt, la reprise et la navigation au clavier sur le graphique.
