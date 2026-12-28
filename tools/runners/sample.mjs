import { execFileSync } from 'node:child_process'
import { localConnection } from './images.mjs'

// Jeu synthétique compressible. Génération bornée dans un conteneur de préparation,
// sans monter de répertoire local. Seul le fichier comprimé en sort sur stdout.
export function sample(image, large) {
  const count = large ? 20 * 1024 ** 2 : 8192
  const program = `import duckdb,sys,shutil
db=duckdb.connect(config={"threads":1,"memory_limit":"384MB"})
db.execute("SET enable_progress_bar = false")
db.execute("""COPY (
  SELECT i::INTEGER as ligne, repeat(chr(65+cast(i%26 as int)),1024) as contenu
  FROM range(${count}) t(i)
) TO '/tmp/essai.parquet' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 8192)""")
with open('/tmp/essai.parquet','rb') as f:
    shutil.copyfileobj(f,sys.stdout.buffer)`
  const bytes = execFileSync(
    'podman',
    [
      ...localConnection(),
      'run',
      '--rm',
      '--pull=never',
      '--network=none',
      '--read-only',
      '--http-proxy=false',
      '--unsetenv-all',
      '--log-driver=none',
      '--cap-drop=ALL',
      '--user=10001:10001',
      '--security-opt=no-new-privileges',
      '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=160m',
      '--memory=1g',
      '--pids-limit=64',
      '--cpus=1',
      '--timeout=150',
      '--entrypoint=/usr/local/bin/python3',
      image,
      '-I',
      '-B',
      '-c',
      program,
    ],
    { maxBuffer: 160 * 1024 ** 2, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  if (bytes.indexOf('PAR1') !== 0 || bytes.lastIndexOf('PAR1') !== bytes.length - 4)
    throw new Error(
      'Flux de génération Parquet incomplet (' +
        bytes.indexOf('PAR1') +
        ', ' +
        (bytes.length - 4 - bytes.lastIndexOf('PAR1')) +
        ').',
    )
  return { count, bytes }
}
