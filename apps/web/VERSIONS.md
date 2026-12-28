# Versions et échange avec Jupyter

**Données et fonctions** affiche l’historique temporaire des calculs réussis et de leurs entrées. Cet historique disparaît avec la session. Une ancienne table copiée dans le carnet devient une cellule de données à part entière. Les [limites du registre](../../libs/domain/REGISTRY.md) s’appliquent séparément des sauvegardes ci-dessous.

## Conserver une étape dans ce navigateur

Dans **Versions locales**, cliquer sur **Enregistrer une version**, nommer éventuellement l’étape et vérifier le contenu avant de confirmer avec **Enregistrer ici**. Aucun enregistrement automatique du carnet n’est déclenché. Les versions sont communes aux carnets de la même origine dans ce profil de navigateur. Les ports de développement et de production ont donc des historiques distincts.

La copie est enregistrée en clair dans IndexedDB. Elle comprend le titre, les cellules, les paramètres, les données intégrées et les dépendances. Les sorties de calcul, le journal, la mémoire du mode interactif et la configuration de l’assistant sont exclus. Un mot de passe écrit dans une cellule reste du texte du carnet et sera conservé. Ne jamais placer de secrets dans les sources ou les libellés de version.

Les versions locales et les métadonnées Trame des exports Jupyter conservent le moteur SQL et l’emplacement logique des sources Parquet. À la réouverture, relier chaque fichier. Son nom et son contenu restent hors du document, sauf si vous les recopiez vous-même, par exemple avec **Copier l’aperçu**.

- **Comparer** identifie les cellules par leur identifiant, puis compare le titre, les noms, l’ordre, les types, les moteurs SQL, les liens et les contenus. Pour les sources, le panneau montre un extrait autour du premier écart de chaque cellule.
- **Ouvrir une copie** crée un nouveau carnet. Le document courant et la version enregistrée restent inchangés. Relire le code avant de l’exécuter.
- La corbeille demande confirmation pour supprimer une version. Supprimer les données du site ou fermer une fenêtre de navigation privée peut également effacer les versions. Pour disposer d’une sauvegarde indépendante du navigateur, exporter un fichier Trame.

Le volet **Environnements de calcul** permet de vérifier les versions des moteurs et leurs limites.

## Importer ou exporter un fichier .ipynb

Trame accepte les carnets [Jupyter nbformat 4](https://nbformat.readthedocs.io/en/latest/format_description.html) jusqu’à 16 Mio. Le document converti doit tenir dans les limites Trame de 8 Mio au total, 2 Mio par source et 500 cellules. Garder l’original, notamment pour retrouver les sorties, pièces jointes, widgets et métadonnées propres à d’autres logiciels.

À l’import, les sources sont lues sans exécuter le code. Les langages reconnus sont Python, SQL, JavaScript et TypeScript. Les cellules brutes ordinaires, les langages inconnus et les commandes spéciales non prises en charge au début d’une cellule deviennent des blocs de texte Markdown. Pour un notebook Jupyter classique qui partage des variables, choisir le mode interactif ou adapter les sources et relier les entrées. Les paquets et fichiers de la machine d’origine ne sont pas importés.

À l’export, un notebook nbformat 4.5 conserve le code et les données incluses sans les résultats. Jupyter utilise un noyau principal. Python est prioritaire s’il est présent. Autrement, le premier langage de code détermine le choix de Deno pour JavaScript et TypeScript ou l’indication du langage SQL. Le noyau approprié doit être installé dans Jupyter. Les autres langages, données, paramètres et configurations de graphiques sont conservés comme cellules brutes.

Les métadonnées `trame` rétablissent les types et les liens lors de la réimportation du fichier. Les modifications du texte dans Jupyter sont prises en compte. Jupyter n’interprète pas les dépendances propres à Trame. Un carnet mêlant plusieurs moteurs ou des paramètres peut donc nécessiter des adaptations pour s’exécuter dans Jupyter. Le format `.trame.json` reste recommandé pour conserver le travail dans Trame.
