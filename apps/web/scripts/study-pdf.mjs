import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { fileURLToPath } from "node:url";
// Run the same canvas renderer as Results Studio on a blank offline page.
export async function renderStudyPDF(bundle) {
  const { outputFiles } = await build({
    entryPoints: [
      fileURLToPath(new URL("../src/state/study-files.ts", import.meta.url)),
    ],
    bundle: true,
    globalName: "studyFiles",
    write: false,
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true });
    await page.addScriptTag({ content: outputFiles[0].text });
    const data = await page.evaluate(async (b) => {
      const data = await studyFiles.pdf(b);
      let encoded = "";
      for (let i = 0; i < data.length; i += 16384)
        encoded += String.fromCharCode(...data.subarray(i, i + 16384));
      return btoa(encoded);
    }, bundle);
    return Buffer.from(data, "base64");
  } finally {
    await browser.close();
  }
}
