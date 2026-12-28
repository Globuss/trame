"""Un canal privé par cellule. Seul Node lit la requête et publie le résultat."""
import socket
import subprocess
import sys

MIB = 1024 * 1024


def receive(stream, limit):
    header = stream.read(4)
    if not header:
        return None
    size = int.from_bytes(header, "big")
    if len(header) != 4 or not 0 < size <= limit:
        raise ValueError("Taille de message invalide.")
    body = stream.read(size)
    if len(body) != size:
        raise EOFError
    return body


def serve(channel):
    with channel.makefile("rb") as stream:
        first = receive(stream, 12 * MIB)
        if first is None:
            return  # Une cellule sans liaison ne charge pas l'analyseur Python.
        import json
        from standalone import prepare

        def send(payload):
            channel.sendall(len(payload).to_bytes(4, "big") + payload)

        def reply(fn):
            try:
                value = json.dumps(fn(), ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
                if len(value) > 2 * MIB:
                    raise ValueError("Résultat Python trop volumineux (2 Mio maximum).")
                send(b'{"value":' + value + b'}')
            except Exception as exc:
                message = type(exc).__name__ + " : " + str(exc)[:1024]
                send(json.dumps({"error": message}).encode())

        functions = {}

        def initialize():
            functions.update(prepare(json.loads(first)))
            return list(functions)

        reply(initialize)
        del first
        while raw := receive(stream, 2 * MIB + 256):
            def call():
                alias, args = json.loads(raw)
                if type(args) is not list:
                    raise ValueError("Liste d’arguments JSON attendue.")
                return functions[alias](*args)

            reply(call)


if __name__ == "__main__":
    sys.path.insert(0, "/opt/trame")
    parent, child = socket.socketpair()
    with parent, child:
        # Node garde son modèle de permissions. La cellule ne lance aucun processus.
        fd = child.fileno()
        with subprocess.Popen([*sys.argv[1:], str(fd)], pass_fds=(fd,)) as runner:
            child.close()
            try:
                serve(parent)
            except (OSError, EOFError, ValueError):
                parent.close()
            sys.exit(runner.wait())
