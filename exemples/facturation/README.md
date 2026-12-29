# Clôture mensuelle, guide de la personne qui observe

Prévoir 3 à 5 séances individuelles de 30 à 45 minutes avec des personnes qui vérifient déjà des factures. Le point à trancher est simple. Une personne peut-elle décider si un lot est exploitable, expliquer sa décision et reprendre le travail le mois suivant sans l’auteur du carnet ?

Pour évaluer ensuite la création autonome, prévoir dix minutes supplémentaires pour [passer d’un CSV à un rapport sur carnet vierge](../carnet-vierge/README.md). Conserver une grille distincte pour cet exercice.

## Préparation

1. Sur un poste d’essai, ouvrir Trame dans un profil de navigateur vierge, sans IA. Vérifier la provenance et le contenu du [carnet de facturation](./participant/facturation.app.trame.json) avant la séance. Il comprend six lignes fictives, une vue DuckDB, un total et deux contrôles. Le navigateur suffit.
2. Donner uniquement [la mission de mars](./participant/mission.txt) et le carnet. Réserver [avril.csv](./participant/avril.csv) pour la deuxième partie. Garder ce guide et le dépôt hors de vue.
3. Pour observer l’usage de DuckLake, préparer séparément un carnet local sur le poste de test avec `npm run trame -- --lake`. Y lier [mars.csv](./mars.csv), nommer la source `factures`, puis choisir **Activer l’historique des données** et **Créer et utiliser la copie**. Enregistrer une sauvegarde dans **Historique du carnet**. Garder ce carnet fermé jusqu’à la dernière partie. L’accès à la table reste sur ce poste.

## Déroulé

| Durée | Consigne ou question | À observer sans intervenir |
| --- | --- | --- |
| 3 min | « Comment avez-vous vérifié votre dernier export ? » | Travail réellement effectué, outils, personne qui les prépare. Ne recueillir aucun identifiant ni fichier réel. |
| 12 min | Donner la mission et laisser la personne travailler. | Premier geste, compréhension du bandeau de confiance, déclenchement du calcul, lignes vérifiées et décision. Si elle hésite à autoriser le calcul, lui demander ce qui lui manque pour décider. |
| 10 min | Donner le fichier d’avril. « Voici le mois suivant. Quel est le montant brut reçu ? De combien a-t-il changé ? Montrez comment vous justifieriez ces deux chiffres demain. » | Première action, conservation de mars, actualisation du résultat, recours à un outil extérieur, distinction entre les deux mois. |
| 5 à 10 min, facultatif | Sur le carnet local où mars est déjà enregistré, donner le même fichier d’avril. « Que feriez-vous de ce fichier ici ? Que voudriez-vous retrouver ensuite ? » | Attente spontanée de remplacer, ajouter, conserver deux fichiers ou créer une version. Arrêter dès que l’intention est claire. |
| 5 min | « Que vérifieriez-vous encore avant l’envoi ? » Puis « Qui préparerait l’outil et qui s’en servirait chez vous ? » | Noter la règle demandée avec un exemple fictif et qui prendrait en charge l’installation. Distinguer une difficulté observée d’une préférence exprimée. |

Ne pas suggérer les mots « version », « NULL » ou « doublon ». Si la personne bloque, demander « À quoi vous attendiez-vous ? ». Noter toute aide, même légère, séparément des étapes autonomes. Vérifier la compréhension du bandeau à la fin, sans encourager une autorisation systématique.

## Corrigé à garder séparé

- **En mars**, le total brut des six lignes atteint 1 000 €. Suspendre l’envoi du lot. Les lignes 5 et 6 partagent F105. Le contrôle d’unicité indique une répétition. Il ne désigne pas quelle ligne supprimer.
- **Les codes clients des lignes 2, 3 et 4** sont inutilisables pour la facturation. Seule la ligne 2 contient un NULL SQL. La ligne 3 contient un texte vide, la ligne 4 un espace. Le contrôle de présence signale donc une seule absence. Relever si la personne se fie à ce seul compte. Après sa décision, lui demander comment elle explique l’écart. Utiliser le carnet intégré pour cette observation, car l’import CSV intégré convertit aussi le champ vide en NULL.
- **En avril**, le total brut atteint 1 250 €, soit +250 € ou +25 % par rapport à mars. Les deux contrôles sont conformes. Un résultat vérifiable exige de retrouver les deux montants et leurs sources. Remplacer le tableau de l’application actualise le lot après calcul. Cela ne crée pas une version DuckLake.
- **Avec DuckLake**, l’import d’un fichier mensuel comme nouvelle version de la même table n’est pas disponible. La correction d’une valeur crée une version. Une personne qui cherche à réimporter avril comme version suivante exprime un besoin produit. Ne pas compter cette étape comme un échec de sa part.

## Grille anonyme

| Séance | Ouverture et confiance | Décision et lignes repérées | Avril, première action et preuve du calcul | Attente sur l’historique | Règle manquante | Aide et temps |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |

Ne conserver ni noms, ni captures, ni données métier. Pour chaque observation, distinguer ce qui s’est produit spontanément de ce qui a suivi une question. Une transmission erronée d’un lot mérite une correction prioritaire. Si plusieurs personnes cherchent spontanément à importer avril dans l’historique de mars, prototyper ce parcours avant d’élargir le catalogue des contrôles. Ces séances identifient les difficultés d’usage. Elles ne mesurent pas la taille du marché.
