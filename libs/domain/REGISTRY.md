# Révisions de résultats

Chaque instance de `RevisionRegistry` suit les calculs réussis d’un carnet. Elle reste en mémoire. Elle ne lit ni le code des cellules, ni la sortie standard, ni les diagnostics. Les valeurs calculées, les noms et la documentation des fonctions peuvent contenir des informations privées.

- `record` prend un instantané JSON du résultat et copie les références exactes de ses entrées. Le numéro commence à 1 par identifiant de cellule, même si plusieurs calculs ont la même date. Un changement de nom conserve cette séquence.
- `history(cellId)` présente les révisions d’une cellule de la plus récente à la plus ancienne. `history()` inclut toutes les cellules du registre, y compris les cellules supprimées. `latest` et `get` sélectionnent la dernière exécution et un numéro précis. `at` sélectionne la date la plus récente antérieure ou égale à l’instant ISO demandé. En cas d’égalité, la dernière exécution l’emporte.
- Une révision absente renvoie `undefined`. Si sa fiche existe encore, vérifier `available` avant d’utiliser `value`. Une valeur `null`, `false` ou `0` peut être disponible. Le registre ne substitue jamais une ancienne valeur à une révision indisponible.

## Limites par registre

Les résultats sont conservés sous forme de JSON UTF-8. Le constructeur accepte un plafond en octets, fixé à 16 Mio par défaut. Un résultat trop grand pour ce plafond garde uniquement sa fiche (`reason: "oversized"`). Sinon, les valeurs les plus anciennes du carnet sont retirées en premier pour libérer la place nécessaire (`reason: "evicted"`). Les consultations ne modifient pas cet ordre.

Les fiches ont leur propre limite de 2 Mio de JSON UTF-8 et de 2 000 révisions. Quand une limite est atteinte, les plus anciennes fiches et leurs valeurs sont supprimées. Les entrées référencées peuvent donc ne plus être consultables. Chaque fiche accepte 500 références et les 64 premières descriptions de fonctions. Le nom, la signature et la documentation sont bornés à 128, 512 et 1 024 unités UTF-16. Le champ `functionsTruncated` signale une coupe.

Les compteurs survivent aux évictions. Au-delà de 8 192 identifiants distincts, le registre refuse les nouvelles cellules. `clear()` efface les fiches, libère leurs valeurs et réinitialise les compteurs.

Les limites portent sur les données sérialisées. Elles excluent les structures JavaScript, les allocations temporaires et les copies du consommateur. Chaque lecture de `value` décode une copie indépendante. Une vue déjà obtenue perd l’accès à une valeur évincée ou effacée, mais les copies déjà lues restent sous la responsabilité de l’appelant.
