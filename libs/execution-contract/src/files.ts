export type LinkedFileFormat = 'parquet' | 'csv' | 'tsv'

// Le format Parquet est la valeur historique du protocole en l’absence de champ format.
// Seule l’extension est utilisée en local, jamais le chemin ni le nom dans la requête.
export function linkedFileFormat(fileName: string): LinkedFileFormat {
  if (/\.csv$/i.test(fileName)) return 'csv'
  if (/\.tsv$/i.test(fileName)) return 'tsv'
  return 'parquet'
}

export function delimitedDiagnostic(message: string) {
  // DuckDB peut inclure la ligne entière, y compris dans une erreur de conversion
  // déclenchée plus tard par la lecture d’une relation Python.
  const line = /CSV Error on Line:\s*(\d{1,20})/i.exec(message)?.[1]
  const where = line ? ' à la ligne ' + line : ''
  if (/invalid unicode|not utf-8 encoded|invalid utf-?8/i.test(message))
    return 'Encodage invalide' + where + '. Enregistrez le fichier CSV ou TSV en UTF-8.'
  if (
    line ||
    /original line|error when sniffing|csv error|invalidinputexception|conversion(exception| error)|could not convert/i.test(
      message,
    )
  )
    return (
      'CSV ou TSV invalide' + where + '. Vérifiez le séparateur, les guillemets et le type des colonnes.'
    )
  return undefined
}
