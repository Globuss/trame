import type { Cell } from '@trame/domain'
import { canPreview } from './sqlViews'
import { RunnerRequestError } from '../runners/application/execution'
import { callsPython, isRustBinding } from '../runners/application/capabilities'
import { types } from './templates'

export type Diagnostic = { title: string; hint: string; viewSuggested?: true }

function viewDiagnostic(cell: Cell): Diagnostic | undefined {
  if (cell.type !== 'sql' || cell.engine !== 'duckdb') return
  if (cell.view)
    return {
      title: 'Aperçu de la vue trop volumineux',
      hint: 'Sélectionnez moins de colonnes ou réduisez la taille des valeurs affichées.',
    }
  if (canPreview(cell))
    return {
      title: 'Résultat trop volumineux pour l’affichage',
      hint: 'Utilisez une vue pour travailler sur toutes les lignes dans une autre cellule DuckDB. Seules les 50 premières seront affichées ici.',
      viewSuggested: true,
    }
}

// Un moteur peut inclure des valeurs, du code ou des chemins dans son message.
// Seuls des libellés connus et des positions numériques sortent de la vue Édition.
function service(status: number) {
  switch (status) {
    case 0:
      return 'Vérifiez que le serveur local de Trame est démarré.'
    case 403:
      return 'Ouvrez Trame directement depuis le serveur local puis réessayez.'
    case 409:
      return 'Le profil a changé. Sélectionnez de nouveau l’environnement.'
    case 410:
      return 'Les variables en mémoire ont été perdues. Utilisez « Tout exécuter » pour redémarrer les moteurs et relancer le carnet.'
    case 412:
      return 'Le module Rust a expiré. Relancez la cellule Rust puis le calcul.'
    case 413:
      return 'Réduisez la taille du code, des entrées ou des fichiers joints.'
    case 415:
      return 'Le serveur refuse le format envoyé. Vérifiez la version de Trame et le proxy.'
    case 422:
      return 'Vérifiez le SELECT de la vue. Si nécessaire, filtrez les lignes ou les colonnes pour respecter la taille du fichier temporaire (512 Mio au maximum selon le profil).'
    case 429:
      return 'Attendez la fin du calcul ou fermez une session inactive avant de relancer.'
    case 502:
      return 'Vérifiez l’image du moteur et les limites du profil.'
    case 503:
      return 'Vérifiez que Podman est démarré sur le serveur.'
    case 504:
      return 'Le calcul a été interrompu ou a dépassé le délai du profil.'
    case 507:
      return 'Libérez de l’espace temporaire sur le serveur.'
    default:
      return 'Vérifiez la configuration du serveur de calcul.'
  }
}

function rustCompilation(detail: string): Diagnostic {
  const match =
    /^Compilation Rust impossible\. ligne (\d{1,7}), colonne (\d{1,7}) error(?:\[(E\d{4})\])?/.exec(
      detail,
    )
  const position = match ? 'Ligne ' + match[1] + ', colonne ' + match[2] + '. ' : ''
  const code = match?.[3]
  let hint = 'Vérifiez la syntaxe et la valeur renvoyée par la cellule.'
  if (code === 'E0308') hint = 'Les types ne correspondent pas. Vérifiez le type de la valeur fournie.'
  else if (code === 'E0425') hint = 'Nom inconnu. Vérifiez la déclaration ou les entrées de la cellule.'
  else if (detail.includes('expected expression')) hint = 'Il manque une valeur ou une expression.'
  else if (detail.includes('delimiter'))
    hint = 'Vérifiez les accolades, les parenthèses et les crochets.'
  return {
    title: 'Compilation Rust impossible' + (code ? ' (' + code + ')' : ''),
    hint: position + hint,
  }
}

export function diagnose(cell: Cell, error: unknown): Diagnostic {
  const detail = error instanceof Error ? error.message : ''
  if (
    detail.startsWith('Table absente de ce navigateur') ||
    detail.startsWith('La table d’origine a été remplacée')
  )
    return {
      title: 'Table indisponible',
      hint: 'Rouvrez la sauvegarde locale d’origine dans le même navigateur ou consultez « Historique des données » en vue Édition.',
    }
  if (detail.startsWith('Limite de calcul ou de taille atteinte.'))
    return {
      title: 'Limite de calcul DuckLake atteinte',
      hint: 'Réduisez le nombre de colonnes ou filtrez les lignes avant le tri ou le regroupement. Le contrôle n’a pas pu aboutir sur toutes les données.',
    }
  if (detail.startsWith('Modifiez la table dans « Historique'))
    return {
      title: 'Table en lecture seule dans cette cellule',
      hint: 'Dans la cellule de données, ouvrez « Historique des données » puis « Remplacer une valeur ».',
    }
  if (
    detail.startsWith('Utilisez une seule version de la table') ||
    detail.startsWith('Interrogez une seule table versionnée')
  )
    return {
      title: 'Plusieurs sources dans la même requête',
      hint: 'Interrogez chaque version séparément puis croisez les résultats réduits dans une autre cellule.',
    }
  if (error instanceof RunnerRequestError) {
    if (error.status === 422) return { title: 'Vue indisponible pour Python', hint: service(422) }
    if (error.status === 410) return { title: 'Session interactive expirée', hint: service(410) }
    const title = error.status
      ? 'Erreur du serveur de calcul (HTTP ' + error.status + ')'
      : 'Serveur de calcul inaccessible'
    return { title, hint: service(error.status) }
  }
  if (cell.type === 'rust' && detail.startsWith('Compilation Rust impossible.'))
    return rustCompilation(detail)
  if (/^(?:ValueError\s*:\s*)?Première ligne trop volumineuse/.test(detail))
    return {
      title: 'Une ligne dépasse 2 Mio',
      hint: 'Sélectionnez moins de colonnes ou réduisez la taille des valeurs avant de les afficher.',
    }
  if (
    /^(?:ValueError\s*:\s*)?(?:Résultat .*trop volumineux|Utilisez une agrégation ou LIMIT 10000)/i.test(
      detail,
    )
  )
    return (
      viewDiagnostic(cell) ?? {
        title: 'Résultat trop volumineux',
        hint: 'Filtrez ou regroupez les données avant de renvoyer le résultat.',
      }
    )
  if (detail.startsWith('Pour lire la vue DuckDB complète dans Python'))
    return {
      title: 'Confirmez la vue à transmettre à Python',
      hint: 'Activez « Utiliser comme vue » dans les réglages de la cellule SQL. Python pourra lire toutes ses lignes avec Podman en mode reproductible.',
    }
  if (detail.startsWith('Une vue DuckDB nécessite'))
    return {
      title: 'Vue utilisable en SQL avec DuckDB',
      hint: 'Liez la vue à une cellule DuckDB. Pour un autre langage ou un graphique, utilisez le résultat réduit de cette requête.',
    }
  if (detail.startsWith('Une écriture a périmé'))
    return {
      title: 'Une entrée a changé pendant le calcul',
      hint: 'Actualisez les résultats ou déplacez la lecture après l’écriture. Pour garder le résultat initial, ajoutez @v suivi de son numéro.',
    }
  if (callsPython(cell)) {
    if (
      detail.includes('Fonction Python remplacée ou expirée') ||
      detail.includes('session Python a été réinitialisée')
    )
      return {
        title: 'Définition Python indisponible',
        hint: 'Relancez la cellule Python qui définit la fonction puis relancez cet appel.',
      }
    if (detail.startsWith('La fonction Python « '))
      return {
        title: 'Fonction Python indisponible',
        hint: 'Si la fonction utilise des imports ou des variables globales, activez le mode interactif. Relancez sa définition puis liez-la avec @.',
      }
    if (detail.startsWith('Erreur dans la fonction Python « '))
      return {
        title: 'Appel Python impossible',
        hint: 'Vérifiez les arguments et le détail de l’erreur dans la cellule en vue Édition.',
      }
  }
  if (cell.bindings?.some(isRustBinding)) {
    if (detail.includes('module Rust') || detail.startsWith('La fonction Rust « '))
      return {
        title: 'Fonction Rust indisponible',
        hint: 'Relancez la cellule Rust puis vérifiez la fonction liée avec @.',
      }
    if (detail.startsWith('Fonction Rust « '))
      return {
        title: 'Appel Rust impossible',
        hint: 'Vérifiez la signature et les arguments dans la cellule en vue Édition.',
      }
  }
  if (cell.type === 'rust' && detail.startsWith('Échec du calcul Rust.'))
    return {
      title: 'Exécution Rust interrompue',
      hint: 'Vérifiez les entrées du calcul et les valeurs attendues par votre code.',
    }
  if (cell.type === 'sql') {
    if (detail.startsWith('Une vue DuckDB est en lecture seule'))
      return {
        title: 'Vue en lecture seule',
        hint: 'Modifiez le SELECT de la vue ou créez une autre vue pour transformer les données.',
      }
    if (detail.startsWith('Une vue DuckDB ne conserve'))
      return {
        title: 'Vue sans instantané complet',
        hint: 'Retirez le suffixe @v et son numéro pour interroger la vue courante. Seul l’aperçu reste en mémoire.',
      }
    if (detail.startsWith('Une vue accepte un seul SELECT'))
      return {
        title: 'Définition de vue attendue',
        hint: 'Utilisez un seul SELECT dans une cellule DuckDB, puis activez « Utiliser comme vue » dans ses réglages. Le nom de la cellule devient celui de la vue.',
      }
    if (detail.startsWith('Cette écriture pourrait modifier deux fois'))
      return {
        title: 'Table déjà modifiée',
        hint: 'Utilisez « Tout exécuter » pour repartir des données d’origine ou lancez directement la cellule d’écriture.',
      }
    if (detail.startsWith('Cet historique a été effacé ou appartient à une autre session'))
      return {
        title: 'Résultats SQL à relier',
        hint: 'Dans « Choisir les données à lire », vérifiez les données avant de choisir « Relier à cette session ».',
      }
    if (detail.startsWith('Sélectionnez DuckDB pour retrouver les colonnes'))
      return {
        title: 'Table vide après suppression',
        hint: 'Choisissez DuckDB dans les réglages de la cellule pour retrouver les colonnes.',
      }
    if (detail.startsWith('Les versions historiques sont en lecture seule'))
      return {
        title: 'Résultat en lecture seule',
        hint: 'Retirez le suffixe @v et son numéro de la table à modifier. Les résultats précédents restent consultables.',
      }
    if (
      detail.startsWith('Un fichier lié reste en lecture seule') ||
      /can only (?:update|delete from) base table/i.test(detail)
    )
      return {
        title: 'Source en lecture seule',
        hint: 'Interrogez le fichier en SQL puis modifiez le résultat dans une autre cellule DuckDB.',
      }
    if (detail.startsWith('Sélectionnez DuckDB dans cette cellule SQL'))
      return {
        title: 'DuckDB requis pour modifier une table',
        hint: 'Dans les réglages de la cellule SQL, choisissez DuckDB puis relancez le calcul.',
      }
    if (detail.startsWith('Pour créer une version de la table'))
      return {
        title: 'Plusieurs instructions SQL',
        hint: 'Placez chaque écriture dans une cellule distincte pour obtenir un résultat par opération.',
      }
    if (/no such table|table .* does not exist|^Liez « .* » aux entrées/i.test(detail))
      return {
        title: 'Table SQL introuvable',
        hint: 'Vérifiez le nom de la table et liez la source avec @.',
      }
    if (/no such column|referenced column .* not found/i.test(detail))
      return {
        title: 'Colonne SQL introuvable',
        hint: 'Vérifiez les noms des colonnes dans le tableau source.',
      }
  }
  if (cell.type === 'quality' && detail.startsWith('La colonne doit contenir au moins un nombre'))
    return {
      title: 'Variation impossible',
      hint: 'Vérifiez que les deux versions contiennent des nombres. Les textes non numériques empêchent de comparer les totaux.',
    }
  if (cell.type === 'quality')
    return {
      title: 'Contrôle qualité impossible',
      hint: [
        'La variation nécessite une version précédente de cette table.',
        'Pour comparer les totaux, choisissez directement une table versionnée.',
        'Choisissez un tableau ou une vue à contrôler.',
        'Choisissez la colonne à contrôler.',
        'Précisez le seuil du contrôle.',
        'Indiquez les valeurs autorisées.',
      ].includes(detail)
        ? detail
        : 'Vérifiez la source, la colonne et les ressources disponibles pour le calcul.',
    }
  const language = types[cell.type]
  if (/syntax error|SyntaxError|IndentationError/i.test(detail))
    return {
      title: 'Syntaxe ' + language + ' invalide',
      hint: 'Vérifiez la syntaxe de la cellule avant de relancer.',
    }
  if (/NameError:|ReferenceError:|is not defined/.test(detail))
    return {
      title: 'Nom inconnu en ' + language,
      hint: 'Vérifiez les déclarations et les entrées liées avec @.',
    }
  if (/^Durée maximale dépassée/.test(detail))
    return {
      title: 'Délai de calcul dépassé',
      hint: 'Réduisez le volume de données ou fractionnez le calcul.',
    }
  return {
    title: 'Échec du calcul ' + language,
    hint: 'Consultez le détail dans la cellule en vue Édition.',
  }
}

export class CellFailure extends Error {
  constructor(
    readonly cellId: string,
    name: string,
    readonly diagnostic: Diagnostic,
  ) {
    super(diagnostic.title + ' dans « ' + name + ' »')
  }
}
