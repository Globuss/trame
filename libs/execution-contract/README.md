# Contrat d’exécution

Cette bibliothèque Nx regroupe les noms de langages, les moteurs disponibles dans le navigateur et les plafonds du protocole en octets. Elle ne dépend ni du navigateur ni de Node.js.

- Le carnet accepte les langages de `cellLanguages`. DuckDB est un choix de moteur pour une cellule SQL.
- Les noms de cellule et les liaisons de fonctions Python sont vérifiés dès la lecture du carnet. Le moteur réutilise les règles de liaison avant chaque appel.
- Les consignes pour une cellule et le format des propositions de carnet sont partagés entre l’assistant du navigateur et l’API. Une proposition reste soumise à la validation du carnet.
- Le navigateur consulte `supportsBrowser` avant de préparer les entrées. L’exécution de Rust nécessite un profil Podman compatible.
- Le catalogue décrit les capacités actives par moteur. Les commandes de session et les références Parquet sont propres au transport et ne font pas partie des documents.
- L’API vérifie le moteur avec `isKernelLanguage`, puis cherche son image dans le profil demandé. Une cellule ne peut pas choisir l’image directement.

Lancer `npx nx test execution-contract` pour tester le contrat. La cible `npx nx build api` utilise les références de projets TypeScript pour livrer le module dans `dist/apps/api/node_modules/@trame/execution-contract`. L’image de production peut ainsi exécuter l’API sans alias TypeScript ni accès au code source.
