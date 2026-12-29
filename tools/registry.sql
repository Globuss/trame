-- Depuis le dossier contenant l’export manuel trame-registre.json.
-- Les objets sont temporaires et disparaissent à la fermeture de la connexion.
CREATE OR REPLACE TEMP TABLE trame_revisions AS
SELECT
    "cellId" AS cell_id,
    revision,
    "name" AS cell_name,
    "type" AS cell_type,
    engine AS sql_engine,
    coalesce(parquet, false) AS parquet_preview,
    "at" AS executed_at,
    ms,
    interactive,
    "bytes" AS result_bytes,
    available AS available_at_export,
    mutation,
    lake.tableId AS lake_table_id,
    lake.version AS lake_version,
    lake.previousVersion AS lake_previous_version,
    inputs,
    -- Un calcul peut lire un instantané DuckLake et produire un résultat complet.
    -- Seule la cellule de données représente la table versionnée elle-même.
    CASE
        WHEN "type" = 'data' AND lake.tableId IS NOT NULL THEN 'ducklake'
        WHEN parquet THEN 'parquet'
        WHEN delimited IN ('csv', 'tsv') THEN delimited
        WHEN "view" THEN 'view'
    END AS preview_kind,
    preview_kind IS NOT NULL AS is_preview
FROM read_json(
    'trame-registre.json',
    format = 'array',
    columns = {
        'cellId': 'VARCHAR',
        'revision': 'BIGINT',
        'name': 'VARCHAR',
        'type': 'VARCHAR',
        'engine': 'VARCHAR',
        'view': 'BOOLEAN',
        'parquet': 'BOOLEAN',
        'delimited': 'VARCHAR',
        'at': 'TIMESTAMPTZ',
        'ms': 'DOUBLE',
        'interactive': 'BOOLEAN',
        'bytes': 'BIGINT',
        'available': 'BOOLEAN',
        'mutation': 'STRUCT(operation VARCHAR, tableId VARCHAR, tableName VARCHAR, previousRevision BIGINT, revision BIGINT, writerId VARCHAR, writerName VARCHAR, writerRevision BIGINT, rows BIGINT)',
        'lake': 'STRUCT(tableId VARCHAR, version BIGINT, previousVersion BIGINT)',
        'inputs': 'STRUCT(cellId VARCHAR, revision BIGINT)[]'
    }
);

-- Les versions DuckLake sont indépendantes des numéros du registre de session.
CREATE OR REPLACE TEMP VIEW trame_snapshots AS
SELECT cell_id, cell_name, revision, executed_at, lake_table_id, lake_version, lake_previous_version,
       is_preview, preview_kind
FROM trame_revisions
WHERE lake_table_id IS NOT NULL AND lake_version IS NOT NULL;

-- Un reçu et une version de table décrivent la même opération. Ne la compter qu'une fois.
CREATE OR REPLACE TEMP VIEW trame_writes AS
SELECT cell_name, revision, executed_at, mutation.operation AS operation,
       mutation.previousRevision AS previous_revision, mutation.writerId AS writer_id,
       mutation.writerName AS writer_name, mutation.writerRevision AS writer_revision,
       mutation.rows AS total_rows
FROM trame_revisions
WHERE mutation.tableId = cell_id;

-- Le numéro de révision suit l’ordre d’enregistrement, même si l’horloge recule.
CREATE OR REPLACE TEMP VIEW trame_latest AS
SELECT *
FROM trame_revisions
QUALIFY row_number() OVER (PARTITION BY cell_id ORDER BY revision DESC) = 1;

-- Inclure les exécutions à l’instant demandé et départager les égalités par numéro.
CREATE OR REPLACE TEMP MACRO trame_at(instant) AS TABLE
SELECT *
FROM trame_revisions
WHERE executed_at <= CAST(instant AS TIMESTAMPTZ)
QUALIFY row_number() OVER (
    PARTITION BY cell_id ORDER BY executed_at DESC, revision DESC
) = 1;

-- Une ligne par entrée déclarée. La source peut avoir changé depuis le calcul.
CREATE OR REPLACE TEMP MACRO trame_provenance(instant) AS TABLE
WITH links AS (
    SELECT cell_id, cell_name, revision, executed_at, unnest(inputs) AS input_ref
    FROM trame_at(instant)
)
SELECT
    l.cell_id,
    l.cell_name,
    l.revision,
    l.executed_at,
    l.input_ref.cellId AS input_cell_id,
    l.input_ref.revision AS input_revision,
    src.cell_name AS input_name,
    src.executed_at AS input_executed_at,
    src.cell_id IS NOT NULL AS input_record_present,
    src.available_at_export AS input_available_at_export,
    src.is_preview AS input_is_preview,
    src.preview_kind AS input_preview_kind
FROM links AS l
LEFT JOIN trame_revisions AS src
    ON src.cell_id = l.input_ref.cellId AND src.revision = l.input_ref.revision;

SELECT * FROM trame_latest ORDER BY cell_id;

-- Par défaut, examiner le dernier instant connu du fichier.
SELECT * FROM trame_provenance((SELECT max(executed_at) FROM trame_revisions))
ORDER BY cell_id, input_cell_id;
