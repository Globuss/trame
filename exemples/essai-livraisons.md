# Une collègue peut-elle reprendre le suivi demain ?

Prévoir cinq séances individuelles de 20 minutes avec des personnes qui rapprochent déjà deux exports de commandes et de suivi. Choisir des personnes qui n’ont pas créé le carnet. Vérifier si chacune peut reprendre le travail sans aide le deuxième jour.

Pour observer aussi la création autonome, prévoir dix minutes supplémentaires en fin de séance pour [passer d’un CSV à un rapport sur carnet vierge](./carnet-vierge/README.md). Chronométrer les deux exercices séparément.

## Préparer chaque séance

1. Ouvrir Trame sur un poste de test, dans un profil de navigateur vierge, sans modèle IA ni profil Podman. Vérifier au préalable le code de l’[application fournie](./livraisons.app.trame.json) et sa provenance. La séance porte sur un fichier connu. Ne pas demander d’autoriser un fichier d’origine inconnue.
2. Remettre uniquement la [mission](./mission-livraisons.txt), l’application et le dossier `jour-2` qui contient [commandes.csv](./jour-2/commandes.csv) et [suivi.csv](./jour-2/suivi.csv). Les chiffres de la première journée sont déjà dans l’application. Garder cette page et le README hors de vue.
3. Demander comment la personne a traité son dernier suivi et combien de temps elle y a passé. Relever le temps déclaré séparément. La taille des exemples fictifs ne permet pas de déduire un gain de temps en production.

## Observer sans guider

Lire la mission. Laisser la personne choisir sa méthode. Démarrer un chronomètre distinct quand elle commence la deuxième journée et l’arrêter à sa réponse finale. En cas d’hésitation, demander « À quoi vous attendiez-vous ? ». Noter le premier obstacle et toute intervention, y compris si elle concerne l’autorisation du carnet. Après deux minutes de blocage, aider juste assez pour observer la suite et marquer l’étape comme aidée.

Terminer par « Quel contrôle referiez-vous avant d’utiliser ce résultat ? » et « Pour quel prochain suivi voudriez-vous reprendre ce fichier ? ». Noter un exemple concret, sans collecter de noms, de données de travail ni de captures.

## Corrigé de l’observateur

| Journée | Seuil | Relances attendues, par retard décroissant | Sans suivi |
|---|---|---|---|
| 1 | 48 h | 1841, 1842, 1844 | 1843 |
| 1 | 72 h | 1841 | 1843 |
| 2 | 72 h | 1903, 1908 | 1906 |
| 2 | 48 h | 1903, 1908, 1902, 1905 | 1906 |

La commande 1902 atteint exactement 72 heures. Elle entre dans la liste à 48 heures. La 1901 est livrée et la 1904 en litige. Les brouillons doivent correspondre aux seules relances. Vérifier que les deux fichiers ont été remplacés et que les résultats sont actualisés. Un chiffre juste obtenu avec un ancien fichier reste une erreur.

## Grille à recopier

| Séance | Jour 1 autonome | Jour 2 autonome | Temps jour 2 | Seuil expliqué | Erreur passée inaperçue | Première difficulté et aide |
|---|---|---|---|---|---|---|
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |

**Décision proposée avant les séances.** Si au moins quatre personnes sur cinq refont le deuxième suivi en moins de cinq minutes, sans aide, et expliquent le cas 1902, proposer un second essai sur leurs propres cas anonymisés. Toute relance erronée acceptée sans vérification passe en priorité. Si plusieurs personnes butent au même endroit, retravailler cette étape puis rejouer le test. Ces cinq séances évaluent le parcours. La demande commerciale reste à mesurer.
