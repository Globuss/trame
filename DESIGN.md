# Trame · Système de design

**Un carnet doit pouvoir se lire comme un document de travail.** Le titre et les notes posent la question. Les graphiques et tableaux fournissent les résultats. Le code, les entrées et les événements permettent de les vérifier. Un collègue peut passer en mode lecture pour parcourir les résultats avec les commandes d’édition masquées.

## Composition

- Une barre latérale sur fond sauge regroupe la création, les carnets et le sommaire de la page. Le repère de confidentialité est placé au bas de la navigation.
- Le bandeau supérieur indique si le carnet est un exemple, s’il reste à exporter ou s’il provient d’un fichier local. « Tout exécuter » est l’unique bouton plein du bandeau et conserve sa position pendant le calcul.
- La feuille centrale mesure au plus 918 px. Le titre reste ancré à gauche. Le texte Markdown s’insère directement dans la page. Une bordure fine délimite les cellules exécutables.
- Le bandeau de cellule de 44 px présente le lancement, le type, le nom réutilisable, l’état et le menu. Le code se lit au-dessus de sa sortie. Les entrées sont accessibles au pied de la cellule et par le menu.
- Les panneaux de provenance, d’activité, de recherche, de comparaison, de versions, de calcul et d’assistance partagent un emplacement à droite. Les dialogues sont réservés aux réglages, aux confirmations et aux transferts de fichiers.

## Écriture et vues

- Le bouton « Ajouter une cellule » ouvre la saisie. Sa flèche donne accès à la liste des types. La commande `/` retrouve les mêmes actions au clavier. Une suggestion sous l’éditeur laisse l’auteur choisir la conversion.
- Les références `@` proposent uniquement des sources compatibles avec le graphe. Le texte de la note reflète la valeur courante ou signale le calcul nécessaire. Les contrôles de saisie gardent un libellé visible, y compris dans la vue Application.
- L’œil ouvre le choix entre Édition, Lecture et Application. Cette dernière vue donne la priorité aux paramètres, aux fichiers et aux résultats. Le bouton principal affiche « Actualiser » en mode reproductible. Les anciennes sorties périmées disparaissent des vues de consultation.
- La poignée de déplacement apparaît en marge au survol. Les options « Monter » et « Descendre » restent disponibles au clavier et sur écran tactile.

- Entre deux cellules, centrer un bouton rond de 28 px dans un intervalle de 36 px. Afficher le repère au survol et au focus, garder le bouton visible sur écran tactile.
- La barre des notes propose des commandes de mise en forme au clavier et à la souris. L’aperçu partage le rendu de la note en lecture.
- La vue Application regroupe les champs et fichiers avant les résultats. Son export propose explicitement l’inclusion des données intégrées. Le rapport imprimable permet une sélection de sections.

## Couleurs

Les variables Tailwind définies dans [style.css](./apps/web/src/style.css) et les composants [shadcn/ui](./apps/web/src/components/ui) servent de référence. Le fichier CSS contient les imports, les tokens et les styles de base appliqués par Tailwind. Composer les vues avec les utilitaires Tailwind et les [styles partagés](./apps/web/src/components/ui/notebook.ts). Les graphiques SVG et CodeMirror emploient ces mêmes variables de couleur.

| Usage | Valeur | Règle |
| --- | --- | --- |
| Feuille et encre | `#FFFFFF` et `#202C29` | Lecture et valeurs principales |
| Sauge et menthe | `#F5F7F4` et `#E1EFE8` | Navigation et sélection |
| Vert principal | `#166452` | Bouton principal, sélection et confirmation |
| Fond au survol | `#E9EFEA` | Zone de réglages et provenance d’une cellule |
| Gris secondaire | `#62706A` | Aide et métadonnées |
| Trait et focus | `#E1E6E1` et `#2A8871` | Séparation, puis repérage au clavier |
| Ambre et brique | `#945015` et `#B13C2D` | Calcul périmé et erreur ou suppression |
| Séries | `#137861` et `#CE8250` | Trait continu et pointillé avec légende, ou barres groupées |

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
| Titre de page | Source Serif 4, 26 à 43 px, graisse 530 |
| Paragraphes | Inter, 15 px, interligne 1,65 |
| Valeur principale | Inter, 26 à 31 px, chiffres tabulaires |
| Interface | Inter, 13 à 14 px, graisse 470 à 600 selon l’action |
| Code et identifiants | JetBrains Mono, 12 à 13 px |

Les trois polices sont locales. Utiliser des pas de 4 à 8 px pour les commandes, de 16 à 24 px pour la page et les graphiques. Les rayons sont proches de 6 px sur les contrôles, 9 px sur les cellules et 14 px sur les dialogues. Les ombres les plus visibles sont réservées aux éléments superposés.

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

Le numéro de version dans l’entête ouvre **Variables et fonctions**. Le panneau présente les mêmes tableaux triables que le carnet. Distinguer visuellement un résultat historique, sa copie dans une nouvelle cellule et le résultat actif. Une fonction liée affiche sa signature en police monospace, le langage d’origine, la cellule et le numéro de version. Réserver la couleur verte aux actions et aux indications de calcul réussi.

## Petits écrans et accessibilité

Les largeurs de volet et de page sont indépendantes. Sous 1 180 px, le panneau de détails se superpose à la feuille. À 860 px, la navigation se replie. Les règles de conteneur adaptent l’entête des cellules, les graphiques et le code à la largeur effectivement disponible. Les tableaux défilent horizontalement dans leur propre cadre.

Les raccourcis complètent les boutons. Préserver les noms accessibles, le focus visible et le retour au clavier après fermeture d’un dialogue. Le rendu SVG possède une alternative tabulaire. Les animations respectent la préférence de réduction de mouvement. Pour chaque évolution, vérifier au minimum la navigation au clavier, le rendu mobile, un titre long, une colonne large, le changement de source et les cas d’erreur.
