# Le design de Trame

Sur la feuille, on lit d’abord le titre et la question posée. On lit ensuite le résultat, puis on peut retrouver le calcul et ses sources. Les commandes de travail restent à la périphérie du document. La marque reprend la structure d’un T en bandes parallèles. La reliure des carnets et les hachures des courbes reprennent cette idée de lignes assemblées.

## Ce qui a guidé les choix

| Observation | Choix pour Trame | Comment le vérifier |
| --- | --- | --- |
| [Hex](https://learn.hex.tech/docs/explore-data/notebook-view/develop-your-notebook) permet de retrouver les cellules depuis un plan et leurs données depuis un explorateur. | Le plan numéroté correspond à la marge de la feuille. Variables ouvre directement les tableaux, valeurs et fonctions. | À 1280 × 720, les cinq cellules du premier carnet doivent être visibles sans faire défiler le sommaire. L’ancienne composition en montrait deux en entier. |
| [marimo](https://docs.marimo.io/guides/apps/) masque par défaut le code dans une application. | Le choix de vue est explicite. L’application montre les entrées, les fichiers et les résultats. On retrouve le même carnet en Édition. | Dans Suivi des livraisons, changer le seuil puis actualiser sans ouvrir l’éditeur. Revenir au code sans perdre le résultat. |
| [Nielsen Norman Group](https://www.nngroup.com/articles/progressive-disclosure/) recommande de réserver un second niveau aux fonctions plus rares. | Lancer, changer de vue, explorer et partager restent accessibles au premier niveau. Les réglages, la comparaison et les opérations sur les cellules sont regroupés par contexte. | Accéder aux mêmes actions au clavier, à la souris et sur écran tactile, y compris lorsque la place manque pour un libellé. |
| [Carbon](https://www.carbondesignsystem.com/building-blocks/foundations/motion/overview) recommande des mouvements discrets pour les tâches répétées. Le [W3C](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) décrit la désactivation des mouvements non essentiels. | Entrée courte, sortie encore plus rapide, pas de rebond. Le mode de mouvement réduit du système est prioritaire. | Les éléments fermés ne doivent plus recevoir de clic ni de focus. Une frappe dans l’éditeur ne doit pas relancer l’animation de la cellule. |

Ces références orientent la conception. Pour tester la compréhension avec des personnes qui découvrent le produit, proposer deux tâches sans indiquer le chemin. Demander de repérer les commandes en retard puis d’expliquer d’où vient un montant. Noter la première action, les retours en arrière, les demandes d’aide et la justesse du résultat.

## Composition

- La navigation sur papier chaud contient la création, l’import, les carnets et le sommaire. Le pied donne accès au journal, aux informations de confidentialité et au guide rapide.
- Le bandeau supérieur indique la vue, l’origine ou l’état de sauvegarde du carnet quand l’espace le permet, et les actions principales. Le titre reste sur la feuille. L’action principale sur fond encre conserve sa place pendant l’exécution.
- La feuille mesure au plus 912 px. Le titre et le texte Markdown suivent le même alignement que les cellules. La marge sert au repérage et au déplacement. Les numéros représentent l’ordre des cellules, indépendamment de leurs versions et de leur ordre d’exécution.
- Une barre de 44 px présente le lancement, le type, le nom réutilisable, l’état et le menu. Le code se lit au-dessus de sa sortie. Les sources sont accessibles en pied de cellule et dans le menu.
- Les panneaux de provenance, d’activité, de recherche, de comparaison, de versions, de calcul et d’assistance partagent un emplacement à droite. Les dialogues sont réservés aux réglages, aux confirmations et aux transferts de fichiers.

## Écriture et vues

- Le bouton « Ajouter une cellule » ouvre la saisie. Sa flèche donne accès à la liste des types. La commande `/` retrouve les mêmes actions au clavier. Une suggestion sous l’éditeur laisse l’auteur choisir la conversion.
- Les références `@` proposent uniquement des sources compatibles avec le graphe. Le texte de la note reflète la valeur courante ou signale le calcul nécessaire. Les contrôles de saisie gardent un libellé visible, y compris dans la vue Application.
- Les trois vues Édition, Lecture et Application sont affichées côte à côte à partir de 1000 px. Sur écran plus étroit, le bouton de la vue courante ouvre le choix. Cette dernière vue donne la priorité aux paramètres, aux fichiers et aux résultats. Le bouton principal affiche « Actualiser » en mode reproductible. Les anciennes sorties périmées disparaissent des vues de consultation.
- La poignée de déplacement apparaît en marge au survol. Les options « Monter » et « Descendre » restent disponibles au clavier et sur écran tactile.
- Entre deux cellules, centrer un bouton rond de 30 px dans un intervalle de 36 px. Afficher le repère au survol et au focus, garder le bouton visible sur écran tactile.
- La barre des notes propose des commandes de mise en forme au clavier et à la souris. L’aperçu partage le rendu de la note en lecture.
- La vue Application regroupe les champs et fichiers avant les résultats. Son export propose explicitement l’inclusion des données intégrées. Le rapport imprimable permet une sélection de sections.

## Couleurs

Les variables Tailwind définies dans [style.css](./apps/web/src/style.css) et les composants [shadcn/ui](./apps/web/src/components/ui) servent de référence. Le fichier CSS contient les imports, les tokens et les styles de base appliqués par Tailwind. Composer les vues avec les utilitaires Tailwind et les [styles partagés](./apps/web/src/components/ui/notebook.ts). Les graphiques SVG et CodeMirror emploient ces mêmes variables de couleur.

| Usage | Valeur | Règle |
| --- | --- | --- |
| Feuille et encre | `#FFFFFF` et `#24231F` | Lecture et valeurs principales |
| Papier et surface active | `#F5F3ED` et `#FCE8DD` | Navigation et sélection |
| Vermillon foncé | `#B8340D` | Actions secondaires et texte d’accent |
| Encre dense | `#191914` | Titres et bouton d’exécution |
| Gris secondaire | `#65625B` | Aide et métadonnées |
| Trait et focus | `#E3E1D9` et `#CB4317` | Séparation, puis repérage au clavier |
| Ambre et carmin | `#855100` et `#AB143C` | Calcul périmé, erreur ou suppression |
| Séries | `#D83A14` et `#384D70` | Courbe continue et zone hachurée, comparaison en pointillés ou barres groupées |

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
| Titre de page | Archivo, 26 à 46 px, graisse 680 |
| Paragraphes | Archivo, 16 px, interligne 1,625 |
| Valeur principale | Source Serif 4, 32 à 40 px sur les graphiques, chiffres tabulaires |
| Interface | Archivo, 13,5 à 14 px, graisse 500 à 600 selon l’action |
| Code et identifiants | JetBrains Mono, 12 à 13 px |

Les trois polices sont locales. Utiliser des pas de 4 à 8 px pour les commandes, de 16 à 24 px pour la page et les graphiques. Les rayons sont de 5 px sur les contrôles et de 8 px sur les cellules et les dialogues. Les ombres les plus visibles sont réservées aux éléments superposés.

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

Viser des [cibles de 24 px au minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) dans les deux dimensions, avec davantage d’espace pour les commandes fréquentes. Les raccourcis complètent les boutons. Préserver les noms accessibles, le focus visible et le retour au clavier après fermeture d’un dialogue. Le rendu SVG possède une alternative tabulaire. Les animations respectent la préférence de réduction de mouvement. Pour chaque évolution, vérifier au minimum la navigation au clavier, le rendu mobile, un titre long, une colonne large, le changement de source et les cas d’erreur.
