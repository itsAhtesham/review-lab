import express from "express";
import { randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { storage, baseline } from "./storage.js";
import { review } from "./review.js";
import { allowed } from "../cli/agent.mjs";

const port = Number(process.env.PORT || 4177);
const base = "http://127.0.0.1:" + port;
const app = express();
const { db, put, get } = await storage();
const random = () => randomBytes(16).toString("hex");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const ai = Boolean(process.env.OPENAI_API_KEY);
const fail = (res, error, status = 400) => res.status(status).json({ error });

app.use((req, res, next) => {
  if (
    req.headers.host !== "127.0.0.1:" + port ||
    (req.headers.origin && req.headers.origin !== base)
  )
    return fail(res, "Use " + base, 403);
  res.set("Cache-Control", "no-store");
  next();
});
app.get("/api/reviews", async (req, res) => {
  const { rows } = await db.query(
    "select id,name,status,created,result,demo,ai from reviews order by created desc limit 50",
  );
  res.json({ rows, ai });
});
app.post(
  "/api/reviews",
  express.raw({ type: "application/zip", limit: "5mb" }),
  async (req, res) => {
    const id = random();
    const demo = req.query.demo === "1";
    const name = String(req.query.name || "Cart example")
      .trim()
      .slice(0, 80);
    if (!demo) {
      try {
        await baseline(req.body);
      } catch {
        return fail(
          res,
          "Choose a valid ZIP with up to 200 source files, 100 KB each and 2 MB total.",
        );
      }
      await put(id, req.body);
    }
    await db.query("insert into reviews(id,name,demo,ai) values($1,$2,$3,$4)", [
      id,
      name,
      demo,
      ai,
    ]);
    res.json({ id });
  },
);

app.get("/api/setup/review/:id", async (req, res) => {
  const { id } = req.params;
  if (!/^[a-f0-9]{32}$/.test(id)) return fail(res, "Invalid review");
  const digest = hash(await readFile("cli/agent.mjs"));
  res.type("text/plain").send(`#!/bin/bash
main() {
  set -eu
  command -v git >/dev/null
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 20 ? 1 : 0)' || { echo "Install Node 20+"; exit 1; }
  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' EXIT
  curl -fsS "${base}/agent.mjs" -o "$dir/agent.mjs"
  node -e 'const fs=require("fs"); if(require("crypto").createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex")!=="${digest}") process.exit(1)' "$dir/agent.mjs"
  node "$dir/agent.mjs" "${base}" "${id}" </dev/tty
}
main
`);
});
app.get("/agent.mjs", (req, res) =>
  res.sendFile(path.resolve("cli/agent.mjs")),
);

app.post("/api/reviews/:id/claim", async (req, res) => {
  const { id } = req.params;
  const token = random();
  const {
    rows: [row],
  } = await db.query(
    "update reviews set status='claimed',token=$1 where id=$2 and status='ready' and created>now()-interval '1 hour' returning demo,ai",
    [hash("Bearer " + token), id],
  );
  if (!row)
    return fail(
      res,
      "Review expired or already claimed. Create a new review.",
      409,
    );
  try {
    const files = row.demo
      ? {
          "cart.js":
            "export function total(price, quantity) {\n  return price * quantity;\n}\n",
        }
      : await baseline(await get(id));
    res.json({
      ...row,
      token,
      files,
      sample: row.demo ? path.resolve("samples") : undefined,
    });
  } catch (e) {
    await finish(id, "failed");
    throw e;
  }
});
async function finish(id, status, result = null) {
  await db.query(
    "update reviews set status=$1,token=null,result=$2 where id=$3",
    [status, JSON.stringify(result), id],
  );
}
app.post("/api/reviews/:id/cancel", async (req, res) => {
  await db.query(
    "update reviews set status='cancelled',token=null where id=$1 and token=$2 and status='claimed'",
    [req.params.id, hash(req.headers.authorization || "")],
  );
  res.json({ ok: true });
});
app.post(
  "/api/reviews/:id/submit",
  express.json({ limit: 62000 }),
  async (req, res) => {
    const { id } = req.params;
    const changes = req.body?.changes;
    if (
      !Array.isArray(changes) ||
      changes.length > 400 ||
      !changes.every(
        (c) =>
          typeof c?.name === "string" &&
          allowed(c.name) &&
          typeof c.diff === "string" &&
          ["modified", "added", "deleted"].includes(c.kind),
      )
    )
      return fail(res, "Invalid changes");
    const {
      rows: [row],
    } = await db.query(
      "update reviews set status='reviewing' where id=$1 and token=$2 and status='claimed' and created>now()-interval '1 hour' returning ai",
      [id, hash(req.headers.authorization || "")],
    );
    if (!row) return fail(res, "Invalid or expired session", 403);
    try {
      const result = await review(changes, row.ai);
      await finish(id, "complete", result);
      res.json(result);
    } catch (e) {
      await finish(id, "failed");
      throw e;
    }
  },
);
app.use("/api", (req, res) => fail(res, "Unknown route", 404));
app.use((err, req, res, next) => {
  console.error(err.name, err.status);
  fail(
    res,
    err.status === 413
      ? "Upload too large"
      : "Review failed. Check storage and model configuration.",
    err.status === 413 ? 413 : 500,
  );
});
app.use(express.static("web/dist"));
app.listen(port, "127.0.0.1", () => console.log(base));
