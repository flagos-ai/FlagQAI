import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { history } from "./joint.mts";
const local = fileURLToPath(
  new URL("../../../studio-runtime/bin/python", import.meta.url),
);
export function cobyla(s, signal) {
  const o = s.limits.optimize,
    axes = o.joint.axes;
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.env.FQ_PYTHON || (existsSync(local) ? local : "python3"),
      ["-I", "-B", fileURLToPath(new URL("./cobyla.py", import.meta.url))],
      { timeout: 45000, signal },
      (err, out, stderr) => {
        if (err)
          return reject(
            Error(
              stderr.includes("sequence changed")
                ? "COBYLA history mismatch. Check the SciPy version."
                : "COBYLA requires a working SciPy installation in the workspace Python runtime.",
            ),
          );
        try {
          const rows = JSON.parse(out);
          if (
            !Array.isArray(rows) ||
            rows.length > 1 ||
            rows.some(
              (v) =>
                v.length !== axes.length ||
                v.some(
                  (x, i) =>
                    !Number.isFinite(x) ||
                    x < axes[i].lower ||
                    x > axes[i].upper,
                ),
            )
          )
            throw Error("Invalid COBYLA parameters.");
          resolve(rows);
        } catch (e) {
          reject(e);
        }
      },
    );
    child.stdin.on("error", reject);
    child.stdin.end(
      JSON.stringify({
        axes,
        history: history(s),
        sign: o.direction === "min" ? 1 : -1,
      }),
    );
  });
}
