import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { ZipFile } from "yazl";
import { buffer } from "node:stream/consumers";
import { once } from "node:events";

const base = "http://127.0.0.1:4177";
assert.equal(
  (await (await fetch(base + "/api/reviews")).json()).ai,
  false,
  "Run smoke tests in local demo mode only",
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(base);
  await page.getByText("Local demo rules").waitFor();
  await page.getByText("Try the example", { exact: false }).click();
  await page.getByText("Copy command").waitFor();
  const url = await page
    .getByText("script", { exact: true })
    .getAttribute("href");
  assert.match(url, /^\/api\/setup\/review\/[a-f0-9]{32}$/);
  const proc = spawn(
    "script",
    ["-qec", "curl -fsS " + base + url + " | bash", "/dev/null"],
    { timeout: 15000 },
  );
  let transcript = "";
  proc.stdout.on("data", (chunk) => {
    transcript += chunk;
    if (chunk.toString().includes("Project folder")) proc.stdin.write("\n");
    if (chunk.toString().includes("Type yes")) proc.stdin.write("yes\n");
  });
  const [code] = await once(proc, "exit");
  console.log(transcript);
  assert.equal(code, 0);
  await page.getByText(/Multiply price/).waitFor();
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from("const x = 1;"), "index.js");
  zip.end();
  await page.locator("input").setInputFiles({
    name: "sample.zip",
    mimeType: "application/zip",
    buffer: await buffer(zip.outputStream),
  });
  await page.getByText("Copy command").waitFor();
  const id = (
    await page.getByText("script", { exact: true }).getAttribute("href")
  )
    .split("/")
    .pop();
  const endpoint = base + "/api/reviews/" + id + "/";
  const claim = await (
    await fetch(endpoint + "claim", { method: "POST" })
  ).json();
  assert.equal(claim.files["index.js"], "const x = 1;");
  assert.equal(
    (await fetch(endpoint + "claim", { method: "POST" })).status,
    409,
  );
  const submit = (token) =>
    fetch(endpoint + "submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: '{"changes":[]}',
    });
  assert.equal((await submit("wrong")).status, 403);
  assert.equal((await submit(claim.token)).status, 200);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByText(/No source changes/).waitFor();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  console.log("Browser and CLI smoke test passed");
} finally {
  await browser.close();
}
