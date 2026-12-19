import {
  stat,
  readFile,
  writeFile,
  mkdtemp,
  rm,
  realpath,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";
import { spawnSync } from "node:child_process";

export function allowed(name) {
  return (
    name.length < 240 &&
    /^[\w./-]+\.(?:[cm]?[jt]sx?|py|go|rs|java|css|html|sql)$/.test(name) &&
    name
      .split("/")
      .every(
        (p) =>
          p &&
          !p.startsWith(".") &&
          ![
            "node_modules",
            "dist",
            "build",
            "vendor",
            "coverage",
            "target",
          ].includes(p),
      )
  );
}

async function scan(root, files = {}, prefix = "", budget = { left: 4000 }) {
  for (const item of await readdir(path.join(root, prefix), {
    withFileTypes: true,
  })) {
    if (--budget.left < 0) throw Error("Choose a smaller folder");
    const name = prefix + item.name;
    if (item.isDirectory() && allowed(name + "/test.js"))
      await scan(root, files, name + "/", budget);
    if (item.isFile() && allowed(name)) {
      if (Object.keys(files).length >= 200)
        throw Error("Limit of 200 source files");
      files[name] = true;
    }
  }
  return files;
}

export async function compare(folder, original) {
  const root = await realpath(folder);
  const current = await scan(root);
  const dir = await mkdtemp(path.join(tmpdir(), "review-"));
  const changes = [];
  try {
    for (const name of new Set([
      ...Object.keys(original),
      ...Object.keys(current),
    ])) {
      if (!allowed(name)) throw Error("Invalid source path");
      let after = "";
      if (current[name]) {
        const file = path.join(root, name);
        if ((await realpath(file)) !== file)
          throw Error("Refusing linked path");
        if ((await stat(file)).size > 100000)
          throw Error("File too large: " + name);
        after = await readFile(file, "utf8");
      }
      const before = original[name] ?? "";
      if (before === after && current[name] && name in original) continue;
      await writeFile(path.join(dir, "before"), before);
      await writeFile(path.join(dir, "after"), after);
      const git = spawnSync(
        "git",
        [
          "diff",
          "--no-index",
          "--no-color",
          "--no-ext-diff",
          "--no-textconv",
          "--",
          "before",
          "after",
        ],
        { cwd: dir, encoding: "utf8" },
      );
      // Git exits 1 when it successfully finds differences.
      if (git.status !== 1 && git.status !== 0)
        throw Error("Git diff failed. Check that Git is installed.");
      changes.push({
        name,
        kind: !current[name]
          ? "deleted"
          : name in original
            ? "modified"
            : "added",
        diff: git.stdout,
      });
      if (Buffer.byteLength(JSON.stringify(changes)) > 60000)
        throw Error("Diff exceeds 60 KB. Choose a smaller project.");
    }
    return changes;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  const [base, id] = process.argv.slice(2);
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  let token;
  async function post(action, data = {}) {
    const r = await fetch(base + "/api/reviews/" + id + "/" + action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(data),
    });
    const body = await r.json();
    if (!r.ok) throw Error(body.error);
    return body;
  }
  try {
    const session = await post("claim");
    token = session.token;
    console.log(
      "Review destination:",
      base,
      session.ai ? "and OpenAI" : "(local demo rules)",
    );
    const location = await terminal.question(
      "Project folder" + (session.demo ? " [Enter for sample]" : "") + ": ",
    );
    if (!location && !session.demo) throw Error("Folder required");
    const changes = await compare(location || session.sample, session.files);
    // Escape control characters from untrusted source before printing.
    for (const { kind, name, diff } of changes) {
      console.log("\n" + kind + " " + name);
      for (const line of diff.split("\n"))
        console.log(JSON.stringify(line).slice(1, -1));
    }
    if (
      changes.length &&
      (await terminal.question("Send these diffs for review? Type yes: ")) !==
        "yes"
    ) {
      await post("cancel");
      return;
    }
    const result = await post("submit", { changes });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    if (token) await post("cancel").catch(() => {});
    throw error;
  } finally {
    terminal.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
