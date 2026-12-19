import { mkdir, readFile, writeFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import yauzl from "yauzl";
import { allowed } from "../cli/agent.mjs";

export async function storage() {
  await mkdir(".data", { recursive: true, mode: 0o700 });
  const db = process.env.DATABASE_URL
    ? new pg.Pool({ connectionString: process.env.DATABASE_URL })
    : new PGlite(".data/db");
  await db.query(`CREATE TABLE IF NOT EXISTS reviews(
 id text primary key, name text not null, status text default 'ready',
 created timestamptz default now(), token text, result jsonb, demo boolean not null, ai boolean not null)`);
  const Bucket = process.env.S3_BUCKET;
  const s3 = Bucket && new S3Client({});
  return {
    db,
    async put(id, Body) {
      if (s3)
        await s3.send(
          new PutObjectCommand({ Bucket, Key: "reviews/" + id + ".zip", Body }),
        );
      else await writeFile(".data/" + id + ".zip", Body, { mode: 0o600 });
    },
    async get(id) {
      if (!s3) return readFile(".data/" + id + ".zip");
      const obj = await s3.send(
        new GetObjectCommand({ Bucket, Key: "reviews/" + id + ".zip" }),
      );
      return Buffer.from(await obj.Body.transformToByteArray());
    },
  };
}

// Read entries as data. Never extract an uploaded path onto the server.
export function baseline(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const files = Object.create(null);
      let bytes = 0;
      zip.on("error", reject);
      zip.on("end", () =>
        Object.keys(files).length
          ? resolve(files)
          : reject(Error("No supported source files")),
      );
      zip.on("entry", (entry) => {
        const name = entry.fileName;
        if (!allowed(name)) return zip.readEntry();
        bytes += entry.uncompressedSize;
        if (
          bytes > 2_000_000 ||
          entry.uncompressedSize > 100000 ||
          Object.keys(files).length >= 200 ||
          name in files
        )
          return reject(Error("Archive exceeds limits or has duplicate files"));
        zip.openReadStream(entry, (err, stream) => {
          if (err) return reject(err);
          let data = "";
          stream.setEncoding("utf8");
          stream.on("data", (chunk) => (data += chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            files[name] = data;
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}
