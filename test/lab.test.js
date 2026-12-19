import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { allowed, compare } from "../cli/agent.mjs";
import { review } from "../server/review.js";
import { baseline } from "../server/storage.js";
import { ZipFile } from "yazl";
import { buffer } from "node:stream/consumers";

test("archive reader filters unsupported and hidden paths", async () => {
  for (const name of [
    "../oops.js",
    "/etc/a.js",
    ".hidden/test.js",
    "node_modules/pkg/index.js",
    "config.env",
  ])
    assert.equal(allowed(name), false);
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from("abc"), "src/a.ts");
  zip.addBuffer(Buffer.from("private"), ".env");
  zip.end();
  const files = await baseline(await buffer(zip.outputStream));
  assert.deepEqual({ ...files }, { "src/a.ts": "abc" });
  await assert.rejects(baseline(Buffer.from("bad")));
});

test("git comparison includes additions and deletions but skips symlinks", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "lab-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, "new.py"), "print(123)");
  await symlink("new.py", path.join(dir, "linked.py"));
  const changes = await compare(dir, { "old.py": "print(1)" });
  assert.deepEqual(
    changes.map((c) => c.kind),
    ["deleted", "added"],
  );
  assert.match(changes[1].diff, /\+print\(123\)/);
});

test("sample reports the arithmetic error", async () => {
  const changes = await compare("samples", {
    "cart.js":
      "export function total(price, quantity) {\n  return price * quantity;\n}\n",
  });
  assert.equal((await review(changes, false)).findings.length, 1);
});

test("model tool round trip drops ungrounded findings", async () => {
  const changes = await compare("samples", {});
  const finding = {
    file: "cart.js",
    comment: "check arithmetic",
    evidence: "  return price + quantity;",
  };
  let turns = 0;
  const client = {
    responses: {
      async create({ input }) {
        if (!turns++)
          return {
            output: [
              {
                type: "function_call",
                call_id: "a",
                name: "read_file",
                arguments: '{"query":"cart.js"}',
              },
            ],
          };
        assert.equal(input.at(-1).type, "function_call_output");
        assert.equal(JSON.parse(input.at(-1).output), changes[0].diff);
        return {
          output: [],
          output_text: JSON.stringify({
            summary: "Test",
            findings: [finding, { ...finding, evidence: "made up" }],
          }),
        };
      },
    },
  };
  assert.deepEqual((await review(changes, true, client)).findings, [finding]);
});
