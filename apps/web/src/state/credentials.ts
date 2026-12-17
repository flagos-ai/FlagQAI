export type Field = {
  saved?: boolean;
  key: string;
  value: string;
  secret: boolean;
  required: boolean;
  env: string;
};
export type Account = {
  id: string;
  name: string;
  platform: string;
  category: string;
  endpoint: string;
  auth: string;
  fields: Field[];
  expires: string;
  notes: string;
  primary: boolean;
};
export type Vault = { accounts: Account[]; templates: Account[] };
export const field = (key = "", secret = true, required = true): Field => ({
  key,
  secret,
  required,
  value: "",
  env: "",
});
export const blank = (): Account => ({
  id: crypto.randomUUID(),
  name: "",
  platform: "",
  category: "custom",
  endpoint: "",
  auth: "Bearer",
  fields: [field("token")],
  expires: "",
  notes: "",
  primary: false,
});
export const methods: Record<string, () => Field[]> = {
  "GitHub PAT": () => [field("token")],
  Bearer: () => [field("token")],
  "API Key": () => [field("api_key")],
  "Access Key": () => [field("access_key"), field("secret_key")],
  Basic: () => [field("username", false), field("password")],
  "OAuth 2.0": () => [
    field("access_token"),
    field("refresh_token", true, false),
  ],
  "Custom headers": () => [field("Authorization")],
  Custom: () => [field()],
};
export function presets() {
  function make(
    platform: string,
    auth: string,
    category = "quantum",
    fields = methods[auth](),
  ) {
    return { ...blank(), id: platform, platform, auth, category, fields };
  }
  return [
    make("IBM Quantum", "API Key", "quantum", [
      field("api_key"),
      field("instance", false, false),
    ]),
    make("QUAFU", "API Key"),
    make("Origin Quantum", "Bearer"),
    make("IonQ", "API Key"),
    make("Amazon Braket", "Access Key", "quantum", [
      ...methods["Access Key"](),
      field("session_token", true, false),
      field("region", false),
    ]),
    make("Azure Quantum", "Custom", "quantum", [
      field("tenant_id", false),
      field("client_id", false),
      field("client_secret"),
      field("resource_id", false),
    ]),
    make("GitHub", "GitHub PAT", "git"),
    make("GitHub Enterprise", "Bearer", "git"),
    make("GitLab", "Bearer", "git"),
    make("Gitee", "Bearer", "git"),
    make("Self-hosted Git", "Bearer", "git"),
    make("Anthropic", "API Key", "model"),
    make("OpenAI", "API Key", "model"),
    make("DeepSeek", "API Key", "model"),
    make("AWS", "Access Key", "cloud"),
    make("Azure", "Custom", "cloud", [
      field("tenant_id", false),
      field("client_id", false),
      field("client_secret"),
    ]),
    make("Alibaba Cloud", "Access Key", "cloud"),
    make("HPC", "Custom", "remote", [
      field("host", false),
      field("username", false),
      field("key_path", false),
    ]),
    make("Slurm", "Bearer", "remote"),
    make("SSH", "Custom", "remote", [
      field("host", false),
      field("username", false),
      field("key_path", false),
    ]),
  ];
}
export function template(a: Account): Account {
  return {
    ...blank(),
    platform: a.platform,
    category: a.category,
    auth: a.auth,
    fields: a.fields.map((f) => ({ ...f, value: "", saved: false })),
  };
}
const norm = (s: string) => s.trim().toLowerCase();
export function validate(a: Account, accounts: Account[], native = false) {
  if (!a.name.trim() || !a.platform.trim() || !a.fields.length)
    return "missing";
  if (accounts.some((b) => a.id !== b.id && norm(a.name) === norm(b.name)))
    return "duplicate";
  if (a.endpoint) {
    try {
      const url = new URL(a.endpoint);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        return "endpoint";
    } catch {
      return "endpoint";
    }
  }
  const keys = new Set(),
    vars = new Set();
  for (const f of a.fields) {
    if (
      !f.key.trim() ||
      f.key.trim() !== f.key ||
      (/[\r\n]/.test(f.value) && a.auth === "Custom headers") ||
      (f.required && !f.value.trim() && !(native && (f.saved || f.env)))
    )
      return "missing";
    if (keys.has(norm(f.key)) || (f.env && vars.has(f.env))) return "duplicate";
    if (f.env && !/^[A-Z_][A-Z0-9_]*$/.test(f.env)) return "env";
    keys.add(norm(f.key));
    if (f.env) vars.add(f.env);
  }
  return null;
}
export function withDefaults(accounts: Account[]) {
  const assigned = new Set(
    accounts.filter((a) => a.primary).map((a) => norm(a.platform)),
  );
  return accounts.map((a) => {
    const id = norm(a.platform);
    if (assigned.has(id)) return a;
    assigned.add(id);
    return { ...a, primary: true };
  });
}
export function saveAccount(v: Vault, a: Account, remember: boolean): Vault {
  const group = (b: Account) => norm(b.platform) === norm(a.platform);
  const others = v.accounts.filter((b) => b.id !== a.id);
  const primary = a.primary || !others.some((b) => group(b) && b.primary);
  const accounts = [
    ...others.map((b) => (primary && group(b) ? { ...b, primary: false } : b)),
    { ...a, primary },
  ];
  const templates = remember
    ? [...v.templates.filter((b) => !group(b)), template(a)]
    : v.templates;
  return { accounts: withDefaults(accounts), templates };
}

const encoder = new TextEncoder();
export type Envelope = {
  version: 1;
  salt: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
};
export async function derive(
  password: string,
  salt = crypto.getRandomValues(new Uint8Array(16)),
) {
  const source = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt },
    source,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { key, salt };
}
export type Session = Awaited<ReturnType<typeof derive>>;
export async function seal(
  value: Vault | Account,
  session: Session,
): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    session.key,
    encoder.encode(JSON.stringify(value)),
  );
  return { version: 1, salt: session.salt, iv, data };
}
export async function unlock(box: Envelope, password: string) {
  if (box.version !== 1) throw Error();
  const session = await derive(password, box.salt);
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: box.iv },
    session.key,
    box.data,
  );
  const vault: Vault = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(vault.accounts) || !Array.isArray(vault.templates))
    throw Error();
  return { session, vault };
}
// A separate key and salt keep a single-account export independent of the vault.
export async function pack(account: Account, password: string) {
  const { salt, iv, data } = await seal(account, await derive(password));
  return new Blob(["FQC1", salt, iv, data], {
    type: "application/octet-stream",
  });
}
// Compare the previous revision inside the write transaction to prevent stale tabs overwriting changes.
export function storage(change?: {
  previous: Envelope | null;
  next: Envelope | null;
}) {
  return new Promise<Envelope | null>((resolve, reject) => {
    const request = indexedDB.open("flagqai-credentials", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("vault");
    request.onerror = request.onblocked = () => reject(Error());
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("vault", change ? "readwrite" : "readonly");
      db.close();
      const store = tx.objectStore("vault");
      const read = store.get("current");
      read.onsuccess = () => {
        if (!change) return;
        const prior: Envelope | null = read.result ?? null;
        if (
          prior?.version !== change.previous?.version ||
          String(prior?.iv) !== String(change.previous?.iv)
        ) {
          tx.abort();
          return;
        }
        if (change.next) store.put(change.next, "current");
        else store.delete("current");
      };
      tx.onabort = () => reject(Error());
      tx.oncomplete = () =>
        resolve(change ? change.next : (read.result ?? null));
    };
  });
}
