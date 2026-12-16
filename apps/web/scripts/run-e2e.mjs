// Isolated CI browser acceptance: no provider credentials or model requests.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const control = await mkdtemp(join(tmpdir(), "flagqai-e2e-control-"));
// Keep one isolated SDK host per concurrent browser project.
const count = process.env.CI ? 3 : 1;
const reservations = [];
for (let i = 0; i < count * 3; i++) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  reservations.push(server);
}
const ports = reservations.map((server) => server.address().port);
await Promise.all(
  reservations.map((server) => new Promise((resolve) => server.close(resolve))),
);
const hosts = [];
for (let i = 0; i < count; i++) {
  const directory = join(control, String(i));
  await mkdir(directory);
  hosts.push({
    FQ_E2E_CONTROL_DIR: directory,
    FQ_TEST_PORT: String(ports[i * 3]),
    FQ_TEST_AGENT_PORT: String(ports[i * 3 + 1]),
    FQ_TEST_PROXY_PORT: String(ports[i * 3 + 2]),
  });
}
const child = spawn(
  process.execPath,
  [
    fileURLToPath(import.meta.resolve("@playwright/test/cli")),
    "test",
    ...process.argv.slice(2),
  ],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      ...hosts[0],
      FQ_TEST_HOSTS: JSON.stringify(hosts),
    },
  },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => child.kill(signal));
const code = await new Promise((resolve) =>
  child.once("exit", (code) => resolve(code ?? 1)),
);
await rm(control, { recursive: true, force: true });
process.exitCode = code;
