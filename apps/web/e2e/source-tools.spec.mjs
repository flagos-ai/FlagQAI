import { test, expect } from "@playwright/test";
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
  await btn("Project context · Off").click();
  const chip = page.getByRole("button", { name: /^lib.py · L/ });
  await chip.click();
  await expect(
    page.getByRole("dialog", { name: "Attachment preview" }),
  ).toContainText("prepare_bell");
  await btn("Close attachment preview").click();
  await page.getByRole("button", { name: /Exclude lib/ }).click();
  await expect(chip).toHaveCount(0);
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
