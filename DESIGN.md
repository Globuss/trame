# Le design de Trame

Un carnet d’analyse doit permettre de répondre à deux questions. Que montre ce résultat ? Comment a-t-il été obtenu ? Dans Trame, la position du résultat, sa légende et ses unités servent de repères lorsqu’on change de vue.

- En **Édition**, on doit pouvoir identifier une source, lire sa requête et vérifier le résultat juste en dessous. Le sommaire reprend les numéros et les icônes de la feuille.
- En **Lecture**, on suit le raisonnement par les notes, les tableaux et les graphiques. En **Application**, on règle les paramètres avant de consulter les résultats. On peut lire le montant de référence à côté de la variation sans survoler une courbe.

Le T de Trame est construit sur une grille. Le bleu nuit délimite la navigation, le fond clair rapproche chaque calcul de sa sortie et le vert signale les actions principales. Les nombres occupent une largeur constante pour faciliter la comparaison ligne à ligne.

## Ce qui a guidé les choix

| Observation | Choix pour Trame | Comment le vérifier |
| --- | --- | --- |
| [Hex](https://learn.hex.tech/docs/explore-data/notebook-view/develop-your-notebook) permet de retrouver les cellules depuis un plan et leurs données depuis un explorateur. | Le plan numéroté correspond à la marge de la feuille. Variables ouvre directement les tableaux, valeurs et fonctions. | À 1280 × 720, les cinq cellules du premier carnet doivent être visibles sans faire défiler le sommaire. L’ancienne composition en montrait deux en entier. |
| [marimo](https://docs.marimo.io/guides/apps/) masque par défaut le code dans une application. | Le choix de vue est explicite. L’application montre les entrées, les fichiers et les résultats. On retrouve le même carnet en Édition. | Dans Suivi des livraisons, changer le seuil puis actualiser sans ouvrir l’éditeur. Revenir au code sans perdre le résultat. |
| [Nielsen Norman Group](https://www.nngroup.com/articles/progressive-disclosure/) recommande de réserver un second niveau aux fonctions plus rares. | Lancer, changer de vue, explorer et partager restent accessibles au premier niveau. Les réglages, la comparaison et les opérations sur les cellules sont regroupés par contexte. | Accéder aux mêmes actions au clavier, à la souris et sur écran tactile, y compris lorsque la place manque pour un libellé. |
| [Carbon](https://www.carbondesignsystem.com/building-blocks/foundations/motion/overview) recommande des mouvements discrets pour les tâches répétées. Le [W3C](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) décrit la désactivation des mouvements non essentiels. | Entrée courte, sortie encore plus rapide, pas de rebond. Le mode de mouvement réduit du système est prioritaire. | Les éléments fermés ne doivent plus recevoir de clic ni de focus. Une frappe dans l’éditeur ne doit pas relancer l’animation de la cellule. |

Ces références orientent la conception. Pour tester la compréhension avec des personnes qui découvrent le produit, proposer deux tâches sans indiquer le chemin. Demander de repérer les commandes en retard puis d’expliquer d’où vient un montant. Noter la première action, les retours en arrière, les demandes d’aide et la justesse du résultat.

## Composition

- La navigation sur fond bleu nuit contient la création, l’import, les carnets et le sommaire. Le pied donne accès au journal, aux informations de confidentialité et au guide rapide.
- Le bandeau supérieur indique la vue, l’origine ou l’état de sauvegarde du carnet quand l’espace le permet, et les actions principales. Le titre reste sur la feuille. L’action principale sur fond vert foncé conserve sa place pendant l’exécution.
- La feuille mesure au plus 1 056 px. Le titre et le texte Markdown suivent le même alignement que les cellules. La marge sert au repérage et au déplacement. Les numéros représentent l’ordre des cellules, indépendamment de leurs versions et de leur ordre d’exécution.
- Une barre de 44 px présente le lancement, le type, le nom réutilisable, l’état et le menu. Le code se lit au-dessus de sa sortie. Les sources sont accessibles en pied de cellule et dans le menu.
- Les panneaux de provenance, d’activité, de recherche, de comparaison, de versions, de calcul et d’assistance partagent un emplacement à droite. Les dialogues sont réservés aux réglages, aux confirmations et aux transferts de fichiers.

## Écriture et vues

- Le bouton « Ajouter une cellule » ouvre la saisie. Sa flèche donne accès à la liste des types. La commande `/` retrouve les mêmes actions au clavier. Une suggestion sous l’éditeur laisse l’auteur choisir la conversion.
- Les références `@` proposent uniquement des sources compatibles avec le graphe. Le texte de la note reflète la valeur courante ou signale le calcul nécessaire. Les contrôles de saisie gardent un libellé visible, y compris dans la vue Application.
- Les trois vues Édition, Lecture et Application sont affichées côte à côte à partir de 1000 px. Sur écran plus étroit, le bouton de la vue courante ouvre le choix. Cette dernière vue donne la priorité aux paramètres, aux fichiers et aux résultats. Le bouton principal affiche « Actualiser » en mode reproductible. Les anciennes sorties périmées disparaissent des vues de consultation.
- La poignée de déplacement apparaît en marge au survol. Les options « Monter » et « Descendre » restent disponibles au clavier et sur écran tactile.
- Entre deux cellules, centrer un bouton rond de 30 px dans un intervalle de 32 px. Afficher le repère au survol et au focus, garder le bouton visible sur écran tactile.
- La barre des notes propose des commandes de mise en forme au clavier et à la souris. L’aperçu partage le rendu de la note en lecture.
- La vue Application regroupe les champs et fichiers avant les résultats. Son export propose explicitement l’inclusion des données intégrées. Le rapport imprimable permet une sélection de sections.

## Couleurs

Les variables Tailwind définies dans [style.css](./apps/web/src/style.css) et les composants [shadcn/ui](./apps/web/src/components/ui) servent de référence. Le fichier CSS contient les imports, les tokens et les styles de base appliqués par Tailwind. Composer les vues avec les utilitaires Tailwind et les [styles partagés](./apps/web/src/components/ui/notebook.ts). Les graphiques SVG et CodeMirror emploient ces mêmes variables de couleur.

| Usage | Valeur | Règle |
| --- | --- | --- |
| Navigation et repère actif | `#132635` et `#72E5CE` | Carnets, sommaire et accès aux outils |
| Fond et cellule | `#F4F7FA` et `#FFFFFF` | Distinguer les cellules par la surface et un filet |
| Action et sélection | `#006961` et `#D9F3EE` | Exécution, vue active et commandes sélectionnées |
| Titres et texte | `#102437` et `#233344` | Résultats, libellés et notes |
| Gris secondaire | `#55687A` | Aide et métadonnées |
| Trait et focus | `#DCE4EA` et `#007E75` | Séparation, puis repérage au clavier |
| Ambre et carmin | `#855100` et `#B12242` | Calcul périmé, erreur ou suppression |
| Séries | `#008477` et `#6861BA` | Courbe continue et zone hachurée, comparaison en pointillés ou barres groupées |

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
| Titre de page | IBM Plex Sans, 26 à 34 px, graisse 600 |
| Paragraphes | IBM Plex Sans, 15,5 px, interligne 1,625 |
| Valeur principale | IBM Plex Sans, 28 à 36 px, graisse 600, chiffres tabulaires |
| Interface | IBM Plex Sans, 14 px pour les commandes, 13 px pour les cellules, 12 px pour les légendes |
| Code et identifiants | JetBrains Mono, 12 à 13 px |

Les deux polices sont locales. Utiliser des pas de 4 à 8 px pour les commandes, de 16 à 24 px pour la page et les graphiques. Les rayons sont de 6 px sur les contrôles, de 10 px sur les cellules et de 12 px sur les dialogues. Les ombres les plus visibles sont réservées aux éléments superposés.

## Lire et comparer les résultats

- Aligner les colonnes numériques et leurs titres à droite. Afficher les nombres au format français sans imposer un arrondi à trois décimales. Distinguer une valeur absente, une chaîne vide et zéro. Conserver les zéros initiaux des identifiants textuels.
- En lecture, dans l’application et dans le rapport imprimable, `ca_2026` devient « CA 2026 » et `hausse_pct` devient « Hausse (%) ». Le suffixe change le libellé uniquement. Si deux colonnes portent alors le même titre, conserver tous les noms d’origine. Garder les clés exactes pour l’édition des données, le SQL et le CSV.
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

Le numéro de version dans l’entête ouvre **Variables et fonctions**. Le panneau présente les mêmes tableaux triables que le carnet. Distinguer visuellement un résultat historique, sa copie dans une nouvelle cellule et le résultat actif. Une fonction liée affiche sa signature en police monospace, le langage d’origine, la cellule et le numéro de version. La coche et la durée signalent la réussite du calcul.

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
