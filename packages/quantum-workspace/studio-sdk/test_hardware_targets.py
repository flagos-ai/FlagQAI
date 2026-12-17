"""Check actual normalized gates against device edges, native basis and final layout."""
from flagquantum import synth
from flagquantum.synth import Output, QArray, QBit, allocate, qft, qfunc


@qfunc
def main(x: Output[QArray[QBit]]) -> None:
    allocate(4, x)
    qft(x)


def test_hardware():
    star = ((0, 1), (0, 2), (0, 3))
    edges = {
        "line": {(0, 1), (1, 2), (2, 3)},
        "ring": {(0, 1), (1, 2), (2, 3), (0, 3)},
        "grid": {(0, 1), (0, 2), (1, 3), (2, 3)},
        star: set(star),
    }
    native = ("h", "cx", "rz", "u3", "ry", "x", "s", "sdg", "t", "tdg")
    for topology, allowed in edges.items():
        for basis in (None, native):
            program = synth.synthesize(main, topology=topology, basis=basis, max_qubits=16)
            ir = program.selection.selected.target.executable
            assert ir.n_wires == 4
            assert all(len(g.wires) == 1 or tuple(sorted(g.wires)) in allowed
                       for g in ir.instructions)
            if basis:
                assert all(g.name in native for g in ir.instructions)
            final = ir.metadata["routing"]["final_logical_to_physical"]
            assert sorted(final) == list(range(4))
            print(topology, "native" if basis else "auto", len(ir.instructions), tuple(final))
    for bad in (((0, 1), (2, 3)), ((0, 0),), ((0, 1), (1, 2)), "unknown"):
        try:
            synth.synthesize(main, topology=bad, max_qubits=16)
        except (ValueError, synth.SynthesisError):
            continue
        raise AssertionError("invalid target was ignored")


if __name__ == "__main__":
    test_hardware()
