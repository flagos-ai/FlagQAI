import { test, expect } from "@playwright/test";
// Project task status is a read-only POST. Count every other non-GET as a write.
function isTaskStatus(route) {
  const request = route.request();
  return request.method() === "POST" &&
    request.url().endsWith("/task") &&
    request.postDataJSON()?.action === "status";
}

const id = "a".repeat(32),
  path = "lib.py";
const project = {
  id,
  name: "demo",
  root: "/demo",
  path: "demo",
  files: [{ path, size: 35, kind: "source" }],
};
const lib = "def square(x):\n    return x*x\n";
const draft = "result = square(4)\n# square\n";
test("F12 opens project source and rename reviews draft edits without touching disk", async ({
  page,
}) => {
  let saves = 0;
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        "fq-react-workspace-v1",
        JSON.stringify({
          name: "scratch",
          language: "python",
          source: "result = square(2)",
          project,
        }),
      ),
    project,
  );
  await page.route("**/api/projects/" + id + "**", (r) => {
    if (isTaskStatus(r)) return r.fulfill({ json: { task: null } });
    if (r.request().method() !== "GET") saves++;
    return r.fulfill({
      json: r.request().url().includes("/file?")
        ? {
            id: "project:" + id + ":" + path,
            project: { id, path },
            path,
            workspace_path: "demo/lib.py",
            source: lib,
            revision: "b".repeat(64),
          }
        : project,
    });
  });
  await page.goto("/#model");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await editor.fill(draft);
  await editor.evaluate((el) => el.setSelectionRange(11, 11));
  await editor.press("F12");
  await expect(editor).toHaveValue(lib);
  await expect
    .poll(() =>
      editor.evaluate((el) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
    )
    .toBe("square");
  const mac = await page.evaluate(() => navigator.platform.includes("Mac"));
  await editor.press(mac ? "Control+Minus" : "Alt+ArrowLeft");
  await expect(editor).toHaveValue(draft);
  await expect.poll(() => editor.evaluate((el) => el.selectionStart)).toBe(11);
  await editor.press(mac ? "Control+Shift+Minus" : "Alt+ArrowRight");
  await expect(editor).toHaveValue(lib);
  await expect.poll(() => editor.evaluate((el) =>
    el.value.slice(el.selectionStart, el.selectionEnd))).toBe("square");
  await btn("Scratch").click();
  await expect(editor).toHaveValue(draft);
  const position = await editor.evaluate((field) => {
    const style = getComputedStyle(field);
    const canvas = document.createElement("canvas").getContext("2d");
    canvas.font = style.fontSize + " " + style.fontFamily;
    return {
      x: parseFloat(style.paddingLeft) + canvas.measureText("result = squ").width,
      y: parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2,
    };
  });
  await editor.click({ position, modifiers: ["ControlOrMeta"] });
  await expect(editor).toHaveValue(lib, { timeout: 4000 });
  await btn("Scratch").click();
  await expect(editor).toHaveValue(draft);
  await editor.focus();
  await editor.evaluate((el) => el.setSelectionRange(11, 11));
  await editor.press("F2");
  await page.getByLabel("Replace with").fill("squared");
  await expect(page.locator(".fq-source-search [role=status]")).toContainText(
    "2 matches",
  );
  await btn("Preview replacements").click();
  await btn("Apply to 2 drafts").click();
  await expect(editor).toHaveValue(draft.replace("square", "squared"));
  await btn("Editor tools").click();
  await btn("Checkpoints (1)").click();
  await btn("Restore drafts").click();
  await expect(editor).toHaveValue(draft);
  await editor.press("Control+Shift+f");
  await page.getByLabel("Search workspace", { exact: true }).fill("square");
  await expect(page.locator(".fq-source-search [role=status]")).toContainText(
    "3 matches",
  );
  expect(saves).toBe(0);
});
test("local diagnostics and AI Tab off by default", async ({ page }) => {
  let calls = 0;
  await page.route("**/v1/sessions", (r) => {
    if (r.request().method() === "POST") calls++;
    return r.continue();
  });
  await page.goto("/#model");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("import sys\ndef f(a,a): return a");
  await page.locator(".fq-line-error").last().click();
  await expect(page.locator(".fq-error-list")).toContainText(
    "Duplicate parameter",
  );
  await expect(page.locator(".fq-error-list")).toContainText("Unused import");
  await page.waitForTimeout(1000);
  expect(calls).toBe(0);
});
test("Ruff flags undefined names and formats without running the draft", async ({
  page,
}) => {
  await page.goto("/#model");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await editor.fill("print(unknown_name)");
  await page.locator(".fq-line-error").first().click();
  await expect(page.locator(".fq-error-list")).toContainText("F821");
  await editor.fill("x=  42");
  await btn("Editor tools").click();
  await btn("Format Python · Ruff").click();
  await expect(editor).toHaveValue("x = 42\n");
  await btn("Editor tools").click();
  await btn("Checkpoints (1)").click();
  await btn("Restore drafts").click();
  await expect(editor).toHaveValue("x=  42");
});
test("semantic search shares its index with opt-in project context and uses drafts", async ({
  page,
}) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        "fq-react-workspace-v1",
        JSON.stringify({
          name: "scratch",
          language: "python",
          source: "result = 2",
          project,
          agentOpen: true,
        }),
      ),
    project,
  );
  let reads = 0;
  await page.route("**/api/projects/" + id + "**", (r) => {
    if (r.request().url().includes("/file?")) {
      reads++;
      return r.fulfill({
        json: {
          id: "project:" + id + ":" + path,
          project: { id, path },
          path,
          workspace_path: "demo/lib.py",
          source: "def prepare_bell():\n    return circuit.cx(0, 1)",
          revision: "b".repeat(64),
        },
      });
    }
    return r.fulfill({ json: project });
  });
  await page.goto("/#model");
  const agent = btn("FlagQAI Agent");
  if ((await agent.getAttribute("aria-expanded")) === "false")
    await agent.click();
  await page.locator("#fq-agent-request").fill("创建纠缠态");
  const related = btn("Related files · Off");
  await expect(related).toHaveAttribute("aria-pressed", "false");
  await related.press("Space");
  await expect(btn("Related files · On")).toBeFocused();
  const chip = page.getByRole("button", { name: /^lib.py · L/ });
  await chip.click();
  await expect(
    page.getByRole("dialog", { name: "Attachment preview" }),
  ).toContainText("prepare_bell");
  await btn("Close attachment preview").click();
  await page.getByRole("button", { name: /Exclude lib/ }).click();
  await expect(chip).toHaveCount(0);
  await btn("Related files · On").press("Space");
  await expect(related).toBeFocused();
  await expect(page.locator(".fq-project-context small")).toHaveCount(0);
  await expect(page.locator("#fq-agent-request")).toHaveValue("创建纠缠态");
  await btn("Editor tools").click();
  await btn("Semantic search").click();
  const query = page.getByLabel("Search workspace", { exact: true });
  await query.fill("创建纠缠态");
  await expect(page.locator(".fq-semantic-hit").first()).toContainText(
    "prepare_bell",
  );
  expect(reads).toBe(1);
  await query.press("Enter");
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await expect(editor).toHaveValue(/prepare_bell/);
  await expect(btn("Semantic search")).toBeHidden();
  await editor.fill("def simulator(): return statevector");
  await btn("Editor tools").click();
  await btn("Semantic search").click();
  await query.fill("模拟");
  await expect(page.locator(".fq-semantic-hit")).toContainText("statevector");
  await query.fill("纠缠");
  await expect(page.locator(".fq-semantic-hit")).toHaveCount(0);
});
test("new project revisions invalidate replacement preview and reuse unchanged files", async ({
  page,
}) => {
  const rev = (n) => String(n).repeat(64);
  let version = 1;
  const reads = [];
  const tree = () => ({
    ...project,
    files: [
      { path: "lib.py", kind: "source", revision: rev(version), size: 10 },
      { path: "other.py", kind: "source", revision: rev(3), size: 9 },
    ],
  });
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        "fq-react-workspace-v1",
        JSON.stringify({
          name: "scratch",
          source: "x = 1",
          language: "python",
          project,
        }),
      ),
    tree(),
  );
  await page.route("**/api/projects/" + id + "**", (r) => {
    const path = new URL(r.request().url()).searchParams.get("path");
    if (!path) return r.fulfill({ json: tree() });
    reads.push(path);
    return r.fulfill({
      json: {
        id: "project:" + id + ":" + path,
        project: { id, path },
        path,
        workspace_path: "demo/" + path,
        source: path === "lib.py" ? "target = " + version : "other = 3",
        revision: rev(path === "lib.py" ? version : 3),
      },
    });
  });
  await page.goto("/#model");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page
    .getByLabel("Quantum model code editor", { exact: true })
    .press("Control+Shift+f");
  await page.getByLabel("Search workspace", { exact: true }).fill("target");
  await btn("Replace").click();
  await page.getByLabel("Replace with").fill("fresh");
  await btn("Preview replacements").click();
  const apply = btn("Apply to 1 drafts");
  await expect(apply).toBeEnabled();
  version = 2;
  await expect(apply).toBeDisabled({ timeout: 6500 });
  await expect.poll(() => reads.filter((p) => p === "lib.py").length).toBe(2);
  expect(reads.filter((p) => p === "other.py")).toHaveLength(1);
  await btn("Back").click();
  await expect(page.locator(".fq-results")).toContainText("target = 2");
});

test("Next edit opens an imported call without saving either file",async({page})=>{
 const files={"lib.py":lib,"main.py":"from lib import square\nresult = square(4)\n"};
 const info={...project,files:Object.keys(files).map(path=>({path,kind:"source",size:40,revision:"b".repeat(64)}))};
 await page.addInitScript(project=>localStorage.setItem("fq-react-workspace-v1",JSON.stringify({name:"scratch",source:"",language:"python",project})),info);
 let writes=0;
 await page.route("**/api/projects/"+id+"**",r=>{
 if (isTaskStatus(r)) return r.fulfill({ json: { task: null } });
 if(r.request().method()!=="GET")writes++;
 const path=new URL(r.request().url()).searchParams.get("path");
 return r.fulfill({json:path?{id:"project:"+id+":"+path,project:{id,path},path,workspace_path:"demo/"+path,source:files[path],revision:"b".repeat(64)}:info});
 });
 await page.goto("/#model");
 const editor=page.getByLabel("Quantum model code editor",{exact:true});
 await page.getByRole("button",{name:"Open lib.py",exact:true}).click();
 await expect(editor).toHaveValue(lib);
 await editor.fill("def square(x, factor):\n    return factor*x*x\n");
 await page.getByTitle("Review call to square(x, factor)").click();
 await expect(editor).toHaveValue(files["main.py"]);
 await expect.poll(()=>editor.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd))).toBe("4");
 await editor.fill("from lib import square\nresult = square(4, 2)\n");
 await expect(page.locator(".fq-next-call")).toHaveCount(0);
 expect(writes).toBe(0);
});
test("Next edit predicts a keyword rename without saving either file",async({page})=>{
 const files={"lib.py":lib,"main.py":"from lib import square\nresult = square(x=4)\n"};
 const info={...project,files:Object.keys(files).map(path=>({path,kind:"source",size:40,revision:"b".repeat(64)}))};
 await page.addInitScript(project=>localStorage.setItem("fq-react-workspace-v1",JSON.stringify({name:"scratch",source:"",language:"python",project})),info);
 let writes=0;
 await page.route("**/api/projects/"+id+"**",r=>{
 if (isTaskStatus(r)) return r.fulfill({ json: { task: null } });
 if(r.request().method()!=="GET")writes++;
 const path=new URL(r.request().url()).searchParams.get("path");
 return r.fulfill({json:path?{id:"project:"+id+":"+path,project:{id,path},path,workspace_path:"demo/"+path,source:files[path],revision:"b".repeat(64)}:info});
 });
 await page.goto("/#model");
 const editor=page.getByLabel("Quantum model code editor",{exact:true});
 await page.getByRole("button",{name:"Open lib.py",exact:true}).click();
 await expect(editor).toHaveValue(lib);
 await editor.fill("def square(value):\n    return value*value");
 await expect(page.locator(".fq-predict")).toContainText("Jump");
 await editor.press("Tab");
 await expect(page.locator(".fq-predict")).toContainText("Accept");
 await expect(editor).toHaveValue(files["main.py"]);
 await editor.press("Tab");
 await expect(editor).toHaveValue(files["main.py"].replace("x=4","value=4"));
 await expect(page.locator(".fq-next-call")).toHaveCount(0);
 expect(writes).toBe(0);
});

test("local symbols, problem navigation and checkpointed fixes work without an Agent", async ({ page }) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  let sends = 0;
  await page.route("**/v1/sessions**", (r) => {
    if (r.request().method() === "POST") sends++;
    return r.continue();
  });
  await page.goto("/#model");
  await editor.fill("shots2 = 100\nprint_result = sho");
  await expect(page.getByRole("option", { name: "shots2" })).toBeVisible();
  await editor.press("Tab");
  await expect(editor).toHaveValue("shots2 = 100\nprint_result = shots2");
  await expect.poll(() => editor.evaluate((el) => el.selectionStart)).toBe(34);
  const source = "import sys\nimport math\nprint(42)";
  await editor.fill(source);
  await editor.press("F8");
  await expect.poll(() => editor.evaluate((el) => el.selectionStart)).toBe(7);
  await editor.press("Shift+F8");
  await expect.poll(() => editor.evaluate((el) => el.selectionStart)).toBe(18);
  const fix = btn("Remove unused import");
  await expect(fix).toHaveCount(2, { timeout: 5000 });
  await editor.press("Control+.");
  await expect(fix.last()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor).toHaveValue("import sys\nprint(42)");
  await btn("Editor tools").click();
  await btn("Checkpoints (1)").click();
  await btn("Restore drafts").click();
  await expect(editor).toHaveValue(source);
  await editor.fill('message = f"{{ready}}"');
  await btn("Remove f prefix").click({ timeout: 5000 });
  await expect(editor).toHaveValue('message = "{ready}"');
  await editor.fill("if True\n    print(1)");
  await btn("Add colon").click({ timeout: 5000 });
  await expect(editor).toHaveValue("if True:\n    print(1)");
  expect(sends).toBe(0);
});

test("OpenQASM register completion and local semicolon fix preserve trailing comments", async ({ page }) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.goto("/#model");
  await btn("OpenQASM").click();
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  const source = "OPENQASM 2.0;\nqreg data[2];\nh ";
  await editor.fill(source + "da");
  await expect(page.getByRole("option", { name: "data", exact: true })).toBeVisible();
  await editor.press("Tab");
  await expect(editor).toHaveValue(source + "data");
  await editor.fill(source + "data[0] // H");
  await editor.press("F8");
  await btn("Add semicolon").click({ timeout: 4000 });
  await expect(editor).toHaveValue(source + "data[0]; // H");
});

test("Monaco local completion and keyboard quick fix update the same draft", async ({ page }) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await page.goto("/#model");
  await editor.fill("import math\nshots = 100\nresult = sho");
  await btn("Editor tools").click();
  await btn("Use Monaco Editor").click();
  await page.locator(".fq-monaco .view-lines").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Space");
  await expect(page.locator(".suggest-widget.visible")).toContainText("shots", { timeout: 4000 });
  await page.keyboard.press("Tab");
  await page.keyboard.press("F8");
  await expect(btn("Remove unused import")).toBeVisible({ timeout: 5000 });
  await page.keyboard.press("Control+.");
  await expect(btn("Remove unused import")).toBeFocused({ timeout: 3000 });
  await page.keyboard.press("Enter");
  await btn("Editor tools").click();
  await btn("Use basic editor").click();
  await expect(editor).toHaveValue("shots = 100\nresult = shots");
});

test("project language service follows drafts for completion, navigation and imports", async ({ page }) => {
  const files = {
    "lib.py": "def measure(x: int) -> str:\n    return str(x)\n",
    "main.py": "import lib as gates\nvalue = gates.",
    "other.py": "from lib import new_gate\nnew_gate()\n",
    "duplicate.py": "def measure(): pass\n",
  };
  const info = { ...project, files: Object.keys(files).map((path) =>
    ({ path, kind: "source", size: files[path].length, revision: "b".repeat(64) })) };
  await page.addInitScript((project) => localStorage.setItem("fq-react-workspace-v1",
    JSON.stringify({ name: "scratch", source: "", language: "python", project })), info);
  let writes = 0;
  await page.route("**/api/projects/" + id + "**", (route) => {
    if (isTaskStatus(route)) return route.fulfill({ json: { task: null } });
    if (route.request().method() !== "GET") writes++;
    const path = new URL(route.request().url()).searchParams.get("path");
    return route.fulfill({ json: path ? { id: "project:" + id + ":" + path, project: { id, path },
      path, workspace_path: "demo/" + path, source: files[path], revision: "b".repeat(64) } : info });
  });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await page.goto("/#model");
  await btn("Open main.py").dblclick();
  await expect(editor).toHaveValue(files["main.py"]);
  await btn("Problems").click();
  const warning = btn("other.py:1 · Cannot find new_gate in lib.py");
  await expect(warning).toBeVisible({ timeout: 5000 });
  await editor.focus();
  await editor.evaluate((e) => e.setSelectionRange(e.value.length, e.value.length));
  await editor.pressSequentially("mea");
  await expect(page.getByRole("option", { name: "def measure(x: int) -> str" })).toBeVisible({ timeout: 3000 });
  await editor.press("Tab");
  await expect(editor).toHaveValue(files["main.py"] + "measure");
  await editor.pressSequentially("(1)");
  const position = await editor.evaluate((el) => {
    const css = getComputedStyle(el);
    return {
      x: parseFloat(css.paddingLeft) + parseFloat(css.fontSize) * 1.5,
      y: parseFloat(css.paddingTop) + parseFloat(css.lineHeight) * 1.5,
    };
  });
  await editor.hover({ position });
  await expect(editor).toHaveAttribute("title", "value: str", { timeout: 3000 });
  await editor.evaluate((el) => {
    const offset = el.value.indexOf("measure");
    el.setSelectionRange(offset, offset);
  });
  await editor.press("F12");
  await expect(editor).toHaveValue(files["lib.py"], { timeout: 3000 });
  await warning.click();
  await expect(editor).toHaveValue(files["other.py"]);
  await expect.poll(() => editor.evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd))).toBe("new_gate");
  await btn("Switch to lib.py").click();
  await editor.fill(files["lib.py"] + "def new_gate() -> int:\n    return 1\n");
  await expect(warning).toHaveCount(0);
  await btn("Switch to main.py").click();
  await editor.fill(files["main.py"] + "ne");
  await editor.press("Control+Space");
  await expect(page.getByRole("option", { name: "def new_gate() -> int" })).toBeVisible({ timeout: 3000 });
  await editor.press("Escape");
  await btn("Editor tools").click();
  await btn("Use Monaco Editor").click();
  await page.locator(".fq-monaco .view-lines").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Space");
  await expect(page.locator(".suggest-widget.visible")).toContainText("new_gate", { timeout: 4000 });
  expect(writes).toBe(0);
});

test("project symbol references and rename exclude unrelated definitions", async ({ page }) => {
  const files = {
    "lib.py": "def measure(x): return x\n",
    "main.py": "import lib as gates\nvalue = gates.measure(1)\n",
    "other.py": "from lib import measure as m\nm(2)\n",
    "duplicate.py": "def measure(): pass\n",
  };
  const info = { ...project, files: Object.keys(files).map((path) =>
    ({ path, kind: "source", size: files[path].length, revision: "b".repeat(64) })) };
  await page.addInitScript((project) => localStorage.setItem("fq-react-workspace-v1",
    JSON.stringify({ name: "scratch", source: "", language: "python", project })), info);
  let writes = 0;
  await page.route("**/api/projects/" + id + "**", (route) => {
    if (isTaskStatus(route)) return route.fulfill({ json: { task: null } });
    if (route.request().method() !== "GET") writes++;
    const path = new URL(route.request().url()).searchParams.get("path");
    return route.fulfill({ json: path ? { id: "project:" + id + ":" + path, project: { id, path },
      path, workspace_path: "demo/" + path, source: files[path], revision: "b".repeat(64) } : info });
  });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByLabel("Quantum model code editor", { exact: true });
  await page.goto("/#model");
  await btn("Open main.py").dblclick();
  await expect(editor).toHaveValue(files["main.py"]);
  const select = async () => {
    await editor.focus();
    await editor.evaluate(el => el.setSelectionRange(el.value.indexOf("measure")+1, el.value.indexOf("measure")+1));
  };
  await select();
  await editor.press("Shift+F12");
  await expect(page.locator(".fq-source-search [role=status]")).toContainText("4 matches in 3 files");
  await page.keyboard.press("Escape");
  await select();
  await editor.press("F2");
  await page.getByLabel("Replace with").fill("x");
  await expect(btn("Preview replacements")).toBeDisabled();
  await page.getByLabel("Replace with").fill("readout");
  await btn("Preview replacements").click();
  await btn("Apply to 3 drafts").click();
  await expect(editor).toHaveValue(files["main.py"].replace("measure","readout"));
  await btn("Editor tools").click();
  await btn("Checkpoints (1)").click();
  await btn("Restore drafts").click();
  await expect(editor).toHaveValue(files["main.py"]);
  expect(writes).toBe(0);
});

test("split editors keep independent drafts, navigation and layout across reload", async ({page}) => {
  const files = {
    "alpha.py": "class Alpha:\n    def run(self):\n        return 1\n",
    "beta.py": "print('second')\n",
    "gamma.py": "print('third')\n",
  };
  const info = {...project, files:Object.keys(files).map(path => ({path,kind:"source",size:files[path].length,revision:"d".repeat(64)}))};
  await page.addInitScript(project => {
    if (!localStorage.getItem("fq-react-workspace-v1"))
      localStorage.setItem("fq-react-workspace-v1",JSON.stringify({name:"scratch",source:"",language:"python",project}));
  },info);
  await page.route("**/api/projects/" + id + "**", route => {
    const path = new URL(route.request().url()).searchParams.get("path");
    return route.fulfill({json:path ? {id:"project:"+id+":"+path,project:{id,path},path,
      workspace_path:"demo/"+path,source:files[path],revision:"d".repeat(64)} : info});
  });
  const b = name => page.getByRole("button",{name,exact:true});
  const item = name => page.getByRole("menuitem",{name,exact:true});
  const editor = page.getByLabel("Quantum model code editor",{exact:true});
  const mac = await page.evaluate(() => navigator.platform.includes("Mac"));
  await page.goto("/#model");
  await b("Open alpha.py").dblclick();
  await expect(editor).toHaveValue(files["alpha.py"]);
  await editor.fill(files["alpha.py"]+"# draft");
  await editor.focus();
  await editor.evaluate(el => el.setSelectionRange(42,42));
  await editor.press("ArrowRight");
  await expect(b("run")).toBeVisible();
  await b("Open beta.py").dblclick();
  await expect(editor).toHaveValue(files["beta.py"]);
  await editor.press(mac ? "Control+Minus" : "Alt+ArrowLeft");
  await expect(editor).toHaveValue(files["alpha.py"]+"# draft");
  await expect.poll(() => editor.evaluate(el => el.selectionStart)).toBe(43);
  await editor.press(mac ? "Control+Shift+Minus" : "Alt+ArrowRight");
  await expect(editor).toHaveValue(files["beta.py"]);
  await b("Switch to alpha.py").dragTo(editor,{targetPosition:{x:30,y:50}});
  const split = page.getByRole("separator",{name:"Resize split editors"});
  await expect(split).toBeVisible();
  const pane = path => page.locator(".fq-editor-pair textarea").and(page.getByLabel(path,{exact:true}));
  await pane("alpha.py").click();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(files["alpha.py"]+"# draft");
  await pane("beta.py").click();
  await expect(editor).toBeFocused();
  await editor.fill("beta = 2");
  const before = await split.getAttribute("aria-valuenow");
  const bounds = await split.boundingBox();
  await page.mouse.move(bounds.x + 3, bounds.y + 40);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 43, bounds.y + 40);
  await expect(split).not.toHaveAttribute("aria-valuenow", before);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(split).toHaveAttribute("aria-valuenow", before);
  await split.press("Shift+ArrowRight");
  const size = await split.getAttribute("aria-valuenow");
  await page.reload();
  await expect(split).toHaveAttribute("aria-valuenow",size);
  await expect(editor).toHaveValue("beta = 2");
  await expect(pane("alpha.py")).toHaveValue(files["alpha.py"]+"# draft");
  await b("Editor tools").click();
  await b("Use Monaco Editor").click();
  const lines = page.locator(".fq-pair-active .fq-monaco .view-lines");
  await expect(page.locator(".fq-editor-pair .fq-monaco")).toHaveCount(2);
  await expect(lines).toContainText("beta");
  await page.keyboard.press("ControlOrMeta+1");
  await expect(lines).toContainText("Alpha");
  await expect(page.locator(".fq-pair-active .fq-monaco textarea.inputarea")).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" changed");
  await page.keyboard.press("ControlOrMeta+2");
  await expect(lines).toContainText("beta");
  await expect(page.locator(".fq-editor-pair .fq-model-center:not(.fq-pair-active) .view-lines")).toContainText("# draft changed");
  await b("Editor tools").click();
  await b("Use basic editor").click();
  await b("Close split").click();
  await b("Switch to beta.py").click({button:"right"});
  await item("Pin tab").click();
  await b("Open gamma.py").dblclick();
  await expect(editor).toHaveValue(files["gamma.py"]);
  await b("Switch to alpha.py").click({button:"right"});
  await item("Close tabs to the right").click();
  await expect(b("Switch to gamma.py")).toHaveCount(0);
  await expect(b("Switch to beta.py")).toBeVisible();
  await editor.press("ControlOrMeta+Shift+t");
  await expect(editor).toHaveValue(files["gamma.py"]);
  await editor.press("ControlOrMeta+p");
  await page.getByRole("combobox",{name:"Find file"}).fill("alpy");
  await page.keyboard.press("Enter");
  await expect(editor).toHaveValue(files["alpha.py"]+"# draft changed");
});
