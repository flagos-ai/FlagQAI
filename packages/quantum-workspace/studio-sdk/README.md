# Optional Studio compiler extension

The upstream [FlagQuantum 0.4.0 source](https://github.com/flagos-ai/FlagQuantum/tree/0c88d5af9cd1f9dd0d39dca8d54309199c81c086)
supports logical and line topology. The Studio extension records source sites
during actual instruction emission, carries them through gate fusion and
routing, and saves a bounded logical circuit in the archive. It supports
rings, grids and connected undirected coupling lists with consecutive sites.
It uses the SDK compiler and its solver for every candidate. The Web client
still rejects incomplete routing evidence.

## Local setup

From the FlagQAI root, with Git, the Web dependencies and Python CPU runtime
installed, use a clean source checkout at the exact revision below. Choose
a new output directory for each build. The following example uses a temporary
directory and runs the Web launcher in a subshell.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  pin=0c88d5af9cd1f9dd0d39dca8d54309199c81c086
  git init -q "$tmp/upstream"
  git -C "$tmp/upstream" fetch --depth=1 https://github.com/flagos-ai/FlagQuantum.git "$pin"
  git -C "$tmp/upstream" -c core.autocrlf=false checkout --detach FETCH_HEAD
  dir=packages/quantum-workspace/studio-sdk
  python3 "$dir/prepare.py" "$tmp/upstream" "$tmp/studio"
  export PYTHONPATH="$tmp/studio"
  python3 "$dir/test_gate_origins.py"
  python3 "$dir/test_hardware_targets.py"
  FQ_COMPUTE_TRANSPORT=local FQ_LOCAL_PYTHON="$(command -v python3)" pnpm web
)
```

The script checks a SHA-256 digest of every relative filename and file
content under `flagquantum/`, excluding Python bytecode caches, before
applying `studio.patch` in a separate copy. It never modifies the source
checkout or site-packages. Stop the launcher to return to your usual SDK.
For SSH execution, the compute host needs the same extension. Local setup
does not install anything remotely.

## Verification and retirement

CI runs the required SDK acceptance on the pristine checkout. Only the
Studio browser server uses the separate extended package. To reproduce
Studio tests locally with a single browser server, set `PYTHONPATH` to the
built directory and run `pnpm --dir apps/web test:e2e synthesis-studio.spec.mjs`.
The archive tests cover source lines, inverse operations and fused rotations.
The hardware tests check gates against device edges, basis and final layout.
These tests do not establish general unitary equivalence.

Retire the patch and isolated build once a merged FlagQuantum revision passes
the same archive, topology and browser tests without the extension. Updating
the pin requires reviewing the compiler changes and package digest together.
