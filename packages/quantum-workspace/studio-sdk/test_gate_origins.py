"""Public synthesis and archive round trips, plus an exact rotation rewrite."""
import tempfile
import unittest
from pathlib import Path

import flagquantum as fq
from flagquantum import synth
from flagquantum.compiler.optimization.canonicalization import (
    CircuitIR, Instruction, merge_adjacent_rotations,
)

KEY = "flagquantum.synthesis.origins"


def polynomial(x: int, y: int) -> int:
    square = x * x
    return square + y


class GateOriginTests(unittest.TestCase):
    def test_fusion_and_cancellation(self):
        def rotation(angle, key):
            return Instruction("rz", (0,), params={"theta": angle}, metadata={KEY: (key,)})

        for angle in (0.25, -0.5):
            result = merge_adjacent_rotations(
                CircuitIR(1, (rotation(0.5, "a"), rotation(angle, "b")))
            )
            if angle < 0:
                self.assertFalse(result.instructions)
            else:
                self.assertEqual(len(result.instructions), 1)
                self.assertEqual(result.instructions[0].metadata[KEY], ("a", "b"))

    def test_compiled_archive(self):
        for topology in (None, "line"):
            with self.subTest(topology=topology), tempfile.TemporaryDirectory() as tmp:
                program = synth.synthesize(
                    polynomial, inputs={"x": synth.UInt(1), "y": synth.UInt(2)},
                    input_state=synth.InputState.uniform(), max_qubits=16, topology=topology,
                )
                path = Path(tmp) / "out.fqx"
                fq.save(path, program.execution)
                ir = fq.load(path).program
                nodes = {n["id"]: n for n in ir.metadata["flagquantum.synthesis"]["nodes"]}
                logical = ir.metadata["flagquantum.synthesis"]["logical_gates"]
                self.assertEqual(len(logical), 18)
                self.assertTrue(all(k in nodes for g in logical for k in g["source_ids"]))
                if topology:
                    self.assertGreater(len(ir.instructions), len(logical))
                expected = {"qint.multiply": 1, "qint.add": 2}
                seen = set()
                preparation = routed = 0
                for gate in ir.instructions:
                    if gate.metadata.get("flagquantum.synthesis.generated") == "input_preparation":
                        self.assertNotIn(KEY, gate.metadata)
                        preparation += 1
                        continue
                    if gate.metadata.get("routing_phase") == "forward":
                        routed += 1
                    self.assertTrue(gate.metadata[KEY])
                    for key in gate.metadata[KEY]:
                        node = nodes[key]
                        op = node["operation"]
                        self.assertEqual(node["line"], polynomial.__code__.co_firstlineno + expected[op])
                        seen.add((op, node["action"]))
                self.assertEqual(preparation, 3)
                self.assertEqual(routed > 0, topology == "line")
                for op in expected:
                    self.assertIn((op, "compute"), seen)
                    self.assertIn((op, "uncompute"), seen)


if __name__ == "__main__":
    unittest.main()
