# Lire la structure d’un carnet avec MCP

La passerelle [mcp.mjs](mcp.mjs) propose un seul outil, `trame_structure`. Il indique le type de chaque cellule et les numéros de ses dépendances. Par exemple, une cellule de données suivie d’une requête SQL qui la lit donne cette réponse.

```json
{
  "cells": [
    { "number": 1, "type": "data", "dependsOn": [] },
    { "number": 2, "type": "sql", "dependsOn": [1] }
  ]
}
```

## Utilisation

1. Exportez explicitement le carnet au format `.trame.json`.
2. Depuis le dépôt local, installez les dépendances avec `npm ci --ignore-scripts` sous Node.js 24. Le script utilise la dépendance de développement `tsx` pour réutiliser le validateur de Trame.
3. Déclarez une commande **stdio** dans votre client MCP de confiance. Adaptez les deux chemins absolus ci-dessous à votre poste. Le client démarre le processus. Aucun serveur HTTP, navigateur, compte ou fournisseur IA n’est nécessaire.

```json
{
  "mcpServers": {
    "trame": {
      "command": "node",
      "args": ["/chemin/vers/notebook/tools/mcp.mjs", "/chemin/vers/rapport.trame.json"]
    }
  }
}
```

4. Appelez `trame_structure` sans argument, par exemple pour identifier les cellules qui dépendent de la première. Pour changer de fichier ou prendre en compte une nouvelle version, redémarrez la passerelle avec le fichier choisi.

## Compatibilité des clients

La passerelle accepte les versions MCP `2025-11-25`, `2025-06-18`, `2025-03-26` et `2024-11-05`. Le client envoie `initialize` avec sa version du protocole, ses capacités et ses informations de version. Il vérifie la version retenue, puis envoie la notification `notifications/initialized` avant tout appel à `tools/list` ou `tools/call`. La réponse de l’outil est un bloc de texte contenant le JSON du graphe.

## Accès aux données

Le processus lit et valide le fichier local au démarrage, y compris les sources qu’il contient. Il refuse les fichiers invalides, les liens symboliques en guise de fichier et les fichiers de plus de 8 Mio. Il ferme ensuite le fichier. Les réponses ne contiennent ni chemin, titre, nom, identifiant d’origine, source, paramètre, valeur ou résultat. Aucune commande ne peut fournir un autre chemin, exécuter du code, écrire un fichier ou modifier un carnet. L’outil n’accède pas à la session ouverte dans le navigateur.

Le client MCP connaît le chemin utilisé pour lancer le processus. Il peut journaliser les réponses ou les transmettre à un modèle externe selon sa configuration. Le nombre de cellules, les langages et les relations entre cellules restent des informations à partager en connaissance de cause.

## Vérification

Depuis la racine du dépôt, `node --test tools/mcp.test.mjs` lance le processus sur des fichiers temporaires. Un client de test attend chaque réponse, découvre l’outil, modifie le fichier de test et vérifie que l’appel renvoie toujours le graphe initial. Les autres cas couvrent la négociation de version, la confidentialité des réponses et le refus des fichiers non valides. Aucun client distant n’est nécessaire.
