"""Une ligne JSON par opération. Les canaux Jupyter restent dans le conteneur."""
import json
import os
import re
import sys
from subprocess import DEVNULL

os.environ.update(
    PATH="/usr/local/bin:/usr/bin:/bin", HOME="/tmp", LANG="C.UTF-8",
    OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", PYTHONDONTWRITEBYTECODE="1",
    JUPYTER_RUNTIME_DIR="/tmp/runtime", IPYTHONDIR="/tmp/ipython",
)

from jupyter_client import KernelManager

MIME = "application/vnd.trame.value"
LOG_LIMIT = 64 * 1024
RESULT_LIMIT = 2 * 1024 * 1024
MAX_LINE = 12 * 1024 * 1024 + 1
INIT = {
    "python": 'exec(open("/opt/trame/kernel.py", encoding="utf-8").read(), {})',
    "r": 'source("/opt/trame/kernel.R", encoding="UTF-8")',
}


class CellError(Exception):
    """Diagnostic destiné à la cellule, sans les détails internes du client."""


def plain(text):
    # L'aide R souligne des caractères avec le retour arrière du terminal.
    return re.sub(r"\x1b\[[0-9;]*[a-zA-Z]|.\x08", "", text)


def diagnostic(content):
    kind = str(content.get("ename", ""))
    message = plain(str(content.get("evalue", ""))).strip()
    if kind == "ERROR":
        return re.sub(r"^<text>:(\d+):(\d+):", r"Ligne \1, colonne \2.", message.removeprefix("Error: "))
    if kind in ("SyntaxError", "IndentationError", "TabError"):
        return kind + " : " + re.sub(r"\(\d+\.py, line (\d+)\)", r"(ligne \1)", message)
    line = re.search(r"Cell In\[\d*\], line (\d+)", plain("\n".join(content.get("traceback", []))))
    location = f" (ligne {line[1]})" if line else ""
    return f"{kind}{location} : {message}"


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


class Output:
    def __init__(self):
        self.log = bytearray()
        self.value = None
        self.error = None

    def receive(self, message):
        # Continuer à vider IOPub jusqu'au statut idle même en cas d'erreur.
        if self.error:
            return
        kind, content = message["msg_type"], message["content"]
        if kind == "stream":
            text = content["text"].encode()
            if len(self.log) + len(text) > LOG_LIMIT:
                self.error = "Affichage trop long (64 Kio maximum)."
            else:
                self.log.extend(text)
        elif kind in ("execute_result", "display_data") and MIME in content["data"]:
            raw = content["data"][MIME]
            if not isinstance(raw, str) or len(raw.encode()) > RESULT_LIMIT:
                self.error = "Résultat non pris en charge ou trop volumineux (2 Mio maximum)."
            else:
                self.value = json.loads(raw)
        elif kind == "error":
            self.error = diagnostic(content)


def execute(client, source):
    output = Output()
    reply = client.execute_interactive(
        source, store_history=False, allow_stdin=False, output_hook=output.receive
    )["content"]
    if output.error:
        raise CellError(output.error)
    if reply.get("status") != "ok":
        raise CellError(plain(str(reply.get("evalue", "Le kernel a interrompu le calcul."))))
    return {"value": output.value, "stdout": output.log.decode()}


def assistance(client, op, source, cursor):
    if type(cursor) is not int or not 0 <= cursor <= len(source):
        raise CellError("Position du curseur invalide.")
    request = client.complete if op == "complete" else client.inspect
    response = request(source, cursor, reply=True, timeout=5)["content"]
    if response.get("status") != "ok":
        raise CellError("Aide indisponible pour cette expression.")
    if op == "complete":
        value = [item for item in response["matches"] if isinstance(item, str) and len(item) <= 256][:100]
    else:
        value = plain(response.get("data", {}).get("text/plain", ""))[:8192]
    return {"value": value, "stdout": ""}


def run(client, language, request):
    source = request.get("source")
    if request.get("language") != language or not isinstance(source, str):
        raise CellError("Langage ou source incompatible avec ce kernel.")
    op = request.get("op", "execute")
    if op in ("complete", "inspect"):
        return assistance(client, op, source, request.get("cursor"))
    inputs, files = request.get("inputs"), request.get("files")
    if op != "execute" or not isinstance(inputs, dict) or not isinstance(files, list):
        raise CellError("Opération ou entrées de cellule invalides.")
    if files and (
        language != "python"
        or len(files) > 8
        or any(
            not isinstance(name, str)
            or not re.fullmatch("[a-z][a-z0-9_]{0,63}", name)
            or name in inputs
            for name in files
        )
    ):
        raise CellError("Fichier incompatible avec la cellule.")
    if language == "python":
        if inputs or files:
            bindings = encode([inputs, files, request.get("fileFormats", {})])
            execute(client, "_trame_bind(" + repr(bindings) + ")")
        result = execute(client, source)
        if request.get("pythonFunctions") is True and re.search(r"^def\s", source, re.MULTILINE):
            # La source est passée comme littéral à l'analyseur, sans seconde exécution.
            functions = execute(client, "_trame_describe(" + repr(source) + ")")["value"]
            if functions:
                result["functions"] = functions
        return result
    # Les deux arguments sont des littéraux de chaîne. Seul le code de la
    # cellule est ensuite interprété par R, jamais les entrées JSON.
    return execute(client, ".trame_run(" + encode(source) + "," + encode(encode(inputs)) + ")")


def main(language):
    manager = KernelManager(kernel_name={"python": "python3", "r": "ir"}[language])
    manager.start_kernel(stdin=DEVNULL, stdout=DEVNULL, stderr=DEVNULL, cwd="/tmp")
    client = manager.client()
    client.start_channels()
    try:
        client.wait_for_ready(timeout=15)
        execute(client, INIT[language])
        while line := sys.stdin.buffer.readline(MAX_LINE + 1):
            if len(line) > MAX_LINE:
                raise CellError("Requête trop volumineuse.")
            try:
                result = run(client, language, json.loads(line))
                response = encode(result)
            except CellError as error:
                response = encode({"error": str(error)[:1000] or "Erreur de cellule."})
            print(response, flush=True)
    finally:
        client.stop_channels()
        manager.shutdown_kernel(now=True)


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception:
        print(encode({"error": "Communication avec le kernel Jupyter interrompue."}), flush=True)
