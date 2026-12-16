import profile from "../../public/examples/synthesis-files/tutorials/basics/quantum_programming/execution_tutorial/overview/pittsburgh_calibration.json" with { type: "json" };

export const snapshotDate = profile.properties_date.slice(0, 10);
export const noiseScript = `import json
import torch
profile = json.loads(${JSON.stringify(JSON.stringify(profile))})

try:
    from flagquantum.compiler.lowering.basis_conversion import convert_basis
    from flagquantum.core.noise import NoiseModel, ReadoutError
    from flagquantum.core.operators.channels import depolarizing_channel, two_qubit_depolarizing_channel
    options = fq.ExecutionOptions(method="density_matrix")
except ImportError:
    from flagquantum.compiler.basis_conversion import convert_basis
    from flagquantum.noise import NoiseModel, ReadoutError, depolarizing_channel, two_qubit_depolarizing_channel
    options = fq.ExecutionOptions(mode="density_matrix")
circuit = convert_basis(program.circuit, gates=profile["basis"]).program
errors = {(name,tuple(wires)):rate for name,wires,rate in profile["gates"]}
model=NoiseModel()
for name,wires in sorted({(op.name,op.wires) for op in circuit.instructions}):
    error=errors[name,wires]
    if error:
        one=len(wires)==1
        channel=depolarizing_channel if one else two_qubit_depolarizing_channel
        model.add(name,channel(torch.tensor((1.5 if one else 1.25)*error,dtype=torch.float64),dtype=torch.complex128),qubits=wires)
def probabilities(noise):
    result=fq.run(circuit,options=options,outputs=fq.probabilities(),noise_model=noise)
    return result.probabilities.reshape(-1).tolist()
ideal=probabilities(None)
noisy=probabilities(model)
for i,(a,b) in enumerate(profile["readout"][:circuit.n_wires]):
    model.add_readout(i,ReadoutError(((1-a,a),(b,1-b))))
print("FQ_NOISE_V1=" + json.dumps([ideal, noisy, probabilities(model), len(circuit.instructions)]))
`;

export function noiseReport(logs?: { text: string }[]) {
  const marker = "FQ_NOISE_V1=";
  const text = logs
    ?.map((l) => l.text)
    .join("")
    .split(marker);
  if (!text || text.length < 2) return;
  try {
    const [ideal, gates, observed, count] = JSON.parse(
      text.at(-1)!.split("\n")[0],
    );
    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      ![2, 4, 8].includes(ideal.length)
    )
      return;
    const series: number[][] = [ideal, gates, observed];
    if (
      !series.every(
        (a) =>
          Array.isArray(a) &&
          a.length === ideal.length &&
          a.every((x) => Number.isFinite(x) && x >= -1e-7 && x <= 1.0000001) &&
          Math.abs(a.reduce((x, y) => x + y, 0) - 1) < 1e-6,
      )
    )
      return;
    const tvd =
      series[0].reduce((d, x, i) => d + Math.abs(x - observed[i]), 0) / 2;
    return { series, count, tvd };
  } catch {
    return;
  }
}
export const percent = (n: number) => (100 * Math.max(0, n)).toFixed(2) + "%";
