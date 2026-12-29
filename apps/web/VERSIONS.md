# Versions et échange avec Jupyter

**Variables et fonctions** affiche l’historique temporaire des calculs réussis et de leurs entrées. Cet historique disparaît avec la session. Une ancienne table copiée dans le carnet devient une cellule de données à part entière. Les [limites du registre](../../libs/domain/REGISTRY.md) s’appliquent séparément des sauvegardes ci-dessous.

## Enregistrer et reprendre un brouillon

Par défaut, Trame n’enregistre aucun carnet automatiquement. Ouvrir **Versions locales**, choisir **Activer** puis **Activer pour ce carnet** après avoir vérifié les données concernées. Ce choix vaut pour le carnet ouvert dans cet onglet. Il prend fin à la fermeture ou au rechargement de la page, et ne s’applique jamais aux autres carnets.

Trame crée une première copie locale immédiatement. Après chaque pause de frappe de 800 ms, les changements remplacent la copie précédente. Le passage à un autre carnet laisse la sauvegarde active. Une exécution seule ou une nouvelle entrée dans le journal ne déclenche aucune écriture.

- **En attente** ou **Enregistrement…** indique que la dernière modification reste à confirmer. Attendre **Brouillon local** avant de fermer l’onglet. Trame tente de terminer les écritures quand la page passe en arrière-plan, sans garantie en cas de fermeture soudaine.
- **Échec local** signifie que Trame ne peut pas confirmer la sauvegarde. Vérifier l’espace disponible et les autorisations du site, puis cliquer sur **Réessayer**. Exporter le carnet avant de quitter si le problème persiste.
- Pour retrouver un travail après fermeture, rouvrir **Versions locales** dans le même profil, choisir le titre et la date dans **Reprendre un brouillon** puis cliquer sur **Reprendre**. La copie s’ouvre sans exécution, avec la sauvegarde automatique désactivée. Relire le code avant d’autoriser le premier calcul. Le brouillon d’origine reste disponible.
- **Désactiver** annule les écritures en attente. Une transaction déjà lancée peut se terminer. Les copies enregistrées restent dans le navigateur, y compris si le carnet est retiré de la session. Utiliser la corbeille du brouillon pour le supprimer et arrêter sa mise à jour. Les versions manuelles restent intactes.

Chaque activation crée un brouillon distinct, même avec deux onglets ouverts sur le même carnet. Les modifications ne fusionnent pas. Si une copie a changé dans l’intervalle, Trame refuse de la supprimer ou de la reprendre à partir d’une liste périmée. Vérifier la dernière date avant de recommencer.

## Conserver une étape dans ce navigateur

Dans **Versions locales**, cliquer sur **Enregistrer une version**, nommer éventuellement l’étape et vérifier le contenu avant de confirmer avec **Enregistrer ici**. Les versions manuelles ne sont jamais remplacées par un brouillon. Les versions et les brouillons sont communs aux carnets de la même origine dans ce profil de navigateur. Les ports de développement et de production ont donc des historiques distincts.

Les brouillons et les versions sont enregistrés **en clair dans IndexedDB** sur cet appareil. Ils comprennent le titre, les cellules, les paramètres, les données intégrées et les dépendances. Les sorties de calcul, le journal, la mémoire du mode interactif et la configuration de l’assistant sont exclus. Un mot de passe écrit dans une cellule reste du texte du carnet et sera conservé. Ne jamais placer de secrets dans les sources ou les libellés de version.

Les versions locales et les métadonnées Trame des exports Jupyter conservent le moteur SQL et l’emplacement logique des sources liées (CSV, TSV et Parquet). À la réouverture, relier chaque fichier. Son nom et son contenu restent hors du document, sauf si vous les recopiez vous-même, par exemple avec **Copier l’aperçu**.

- **Comparer** identifie les cellules par leur identifiant, puis compare le titre, les noms, l’ordre, les types, les moteurs SQL, les liens et les contenus. Pour les sources, le panneau montre un extrait autour du premier écart de chaque cellule.
- **Ouvrir une copie** crée un nouveau carnet. Le document courant et la version enregistrée restent inchangés. Relire le code avant de l’exécuter.
- La corbeille demande confirmation pour supprimer une version. Supprimer les données du site ou fermer une fenêtre de navigation privée peut également effacer les versions et les brouillons. Pour disposer d’une sauvegarde indépendante du navigateur, exporter un fichier Trame.

Le volet **Environnements de calcul** permet de vérifier les versions des moteurs et leurs limites.

## Importer ou exporter un fichier .ipynb

Trame accepte les carnets [Jupyter nbformat 4](https://nbformat.readthedocs.io/en/latest/format_description.html) jusqu’à 16 Mio. Le document converti doit tenir dans les limites Trame de 8 Mio au total, 2 Mio par source et 500 cellules. Garder l’original, notamment pour retrouver les sorties, pièces jointes incompatibles, widgets et métadonnées propres à d’autres logiciels.

À l’import, les sources sont lues sans exécuter le code. Les langages reconnus sont Python, SQL, JavaScript et TypeScript. Les cellules brutes ordinaires, les langages inconnus et les commandes spéciales non prises en charge au début d’une cellule deviennent des blocs de texte Markdown. Pour un notebook Jupyter classique qui partage des variables, choisir le mode interactif ou adapter les sources et relier les entrées. Les paquets et fichiers de la machine d’origine ne sont pas importés.

Les images PNG, JPEG et WebP référencées dans une note avec `![Description](attachment:figure.png)` utilisent les pièces jointes natives de Jupyter. Les fichiers d’origine conservent leurs métadonnées. Trame accepte les noms composés de lettres ASCII, de chiffres, de points, de tirets et de traits de soulignement. Les pièces non utilisées ou incompatibles sont signalées à l’import.

À l’export, un notebook nbformat 4.5 conserve le code et les données incluses sans les résultats. Jupyter utilise un noyau principal. Python est prioritaire s’il est présent. Autrement, le premier langage de code détermine le choix de Deno pour JavaScript et TypeScript ou l’indication du langage SQL. Le noyau approprié doit être installé dans Jupyter. Les autres langages, données, paramètres et configurations de graphiques sont conservés comme cellules brutes.

Les métadonnées `trame` rétablissent les types et les liens lors de la réimportation du fichier. Une vue DuckDB reste une vue et les contrôles qualité retrouvent leurs règles. Les modifications du texte dans Jupyter sont prises en compte. Jupyter n’interprète pas les dépendances propres à Trame. Un carnet mêlant plusieurs moteurs ou des paramètres peut donc nécessiter des adaptations pour s’exécuter dans Jupyter. Le format `.trame.json` reste recommandé pour conserver le travail dans Trame.

Pour une table DuckLake, le fichier conserve son empreinte publique et les références SQL telles que `ventes@v1`. Les données de la table, ses instantanés et sa clé d’accès restent sur le poste d’origine. Pour relire ces versions, ouvrir la sauvegarde locale d’origine. Une nouvelle importation du fichier Jupyter ne donne pas accès à la table.
