import gc
import unittest
import weakref

from live import LiveFunctions


class LiveFunctionsTest(unittest.TestCase):
    def setUp(self):
        self.live = LiveFunctions()
        self.workspace = {}

    def publish(self, source, publication="a"):
        exec(source, self.workspace)
        return self.live.describe(source, self.workspace, publication)

    def test_reads_current_globals_without_replaying_source(self):
        exec("import math\nbase = 10\ncalls = []", self.workspace)
        entries = self.publish(
            "calls.append('init')\n"
            "def ajuster(n: int) -> float:\n"
            "    calls.append(n)\n"
            "    return math.sqrt(n) * base"
        )
        self.assertEqual(entries[0]["signature"], "ajuster(n: int) -> float")
        self.assertEqual(self.live.invoke("a", "ajuster", [4]), 20)
        self.workspace["base"] = 100
        self.assertEqual(self.live.invoke("a", "ajuster", [9]), 300)
        self.assertEqual(self.workspace["calls"], ["init", 4, 9])

    def test_does_not_evaluate_or_display_default_and_annotations(self):
        entries = self.publish(
            "class Valeur:\n"
            "    def __repr__(self): raise AssertionError()\n"
            "def f(x: Valeur() = Valeur(), y: str = 'confidentiel') -> str: return y"
        )
        self.assertEqual(entries, [{
            "name": "f", "signature": "f(x = ..., y: str = ...) -> str",
            "documentation": "", "params": ["unknown", "str"], "returns": "str",
        }])
        self.assertEqual(self.live.invoke("a", "f", []), "confidentiel")

    def test_expires_replaced_functions_even_if_another_reference_survives(self):
        self.publish("def f(): return 1")
        previous = self.workspace["f"]
        self.publish("def f(): return 2", "b")
        self.assertEqual(previous(), 1)
        with self.assertRaisesRegex(ValueError, "remplacée"):
            self.live.invoke("a", "f", [])
        self.assertEqual(self.live.invoke("b", "f", []), 2)
        self.workspace["f"].__code__ = previous.__code__
        with self.assertRaisesRegex(ValueError, "remplacée"):
            self.live.invoke("b", "f", [])

    def test_does_not_retain_deleted_functions(self):
        self.publish("def f(): return 1")
        ref = weakref.ref(self.workspace.pop("f"))
        gc.collect()
        self.assertIsNone(ref())
        with self.assertRaisesRegex(ValueError, "expirée"):
            self.live.invoke("a", "f", [])

    def test_publishes_only_public_synchronous_definitions_from_this_cell(self):
        exec("def autre(): pass", self.workspace)
        self.assertEqual(self.publish(
            "def _private(): pass\n"
            "def masque(): pass\nmasque = 0\n"
            "def repete(): pass\ndef repete(): pass\n"
            "def gen(): yield 1\n"
            "def nomme(*, x): return x\n"
            "async def attendre(): pass"
        ), [])
        with self.assertRaisesRegex(ValueError, "expirée"):
            self.live.invoke("a", "autre", [])


if __name__ == "__main__":
    unittest.main()
