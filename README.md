# Review Lab

Build a mental model of a one-command code review by tracing one change through React, Express, Bash, Git, PostgreSQL and an optional OpenAI tool loop.

## Run the cart example

Use Node 20.19+ or 22.12+, npm, Git, Bash and curl on Linux or macOS. From this directory run the following. Dependencies are already installed in the original workspace.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4177 and click **Try the example**. Inspect the script and agent links. Paste the generated command into a second terminal. Press Enter for the sample folder. Look for the line that changed from multiplication to addition. Type **yes** to submit it.

The result should explain why three $5 items cost $15. The default reviewer knows only this specific cart mistake. A clean result from that rule tells you nothing about other bugs.

**First exercise** — Change the plus sign in [samples/cart.js](samples/cart.js) to a multiplication sign. Start a fresh example. The comparison now matches the original, so the reviewer skips analysis. Restore the plus sign before running tests.

## Trace one request

1. In [web/main.jsx](web/main.jsx), find `create`. Open the browser Network tab, then create a session. The POST response contains a random ID. React combines it with the page origin to create the command. Watch GET requests refresh the history every 2.5 seconds.
2. In [server/index.js](server/index.js), find `/api/setup/review/:id`. Express serves Bash as text. curl writes that text to standard output and the pipe connects it to Bash's standard input. The wrapper downloads the standalone agent, checks a SHA-256 digest and runs it with input redirected from `/dev/tty`. This lets Node ask questions even while Bash is reading the script from the pipe. The EXIT trap removes the temporary download.
3. In [cli/agent.mjs](cli/agent.mjs), follow `main` to `post('claim')`. The SQL UPDATE changes only a ready row. If two terminals race, just one gets a token and the original files. The database stores a hash of the bearer header. A fresh command is needed for each run.
4. Follow `compare`. It scans supported files, writes each pair to a temporary directory and runs Git with `--no-index`. Git can compare ordinary files outside a repository. Exit status 1 means differences were found. No project code runs. Declining the prompt cancels the session. An empty comparison sends an empty list automatically.
5. Find the submit route. It checks the token, changes the state to reviewing and calls [server/review.js](server/review.js). In AI mode the model gets file names and requests data through functions. The server answers from approved diffs, including their context lines. There is no live filesystem access for the model. Follow the mocked exchange in [test/lab.test.js](test/lab.test.js). Evidence matching checks the quoted line, not the correctness of the conclusion.
6. Read [server/storage.js](server/storage.js). Results live in a JSONB column. Restart the server to see persistence. The dashboard shows the latest 50 sessions.

To step through the CLI without downloading anything, create a new session and substitute the final URL segment for REVIEW_ID in this command from the project root.

```sh
node --inspect-brk cli/agent.mjs http://127.0.0.1:4177 REVIEW_ID
```

## Try your own small project

Make an original ZIP before editing. For a Git project run this from its root.

```sh
git archive --format=zip -o /tmp/original.zip HEAD
```

Check the archive for secrets. **The whole ZIP is stored when uploaded**, including files excluded from comparison. Choose Upload baseline ZIP, then enter the absolute path to the edited folder in the terminal. Both roots must match. A ZIP containing an extra parent directory will produce misleading additions and deletions.

The learning example handles small UTF-8 source trees with simple ASCII paths. See `allowed` for the exact extensions and exclusions. It skips hidden paths and common build directories. Limits include a 5 MB ZIP, 200 source files, 100 KB each, 2 MB of original source, 4,000 local directory entries and 60 KB of serialized changes. Review the preview for sensitive content before confirming.

## Optional integrations

Copy .env.example to .env and set only the options you need. Restart with npm run dev after edits. This script builds the React app once and starts Express. It has no hot reload.

- **OpenAI** — Set OPENAI_API_KEY on the server. Optionally set OPENAI_MODEL. Create a new session and check that the UI shows OpenAI enabled. Approved code may be sent to OpenAI and API charges may apply. The loop allows six responses. See the [function calling guide](https://developers.openai.com/api/docs/guides/function-calling).
- **PostgreSQL** — Set DATABASE_URL to an existing database where you can create tables. Otherwise PGlite runs PostgreSQL locally in .data/db. Switching databases leaves the previous history behind.
- **S3** — Set S3_BUCKET and AWS_REGION and configure the AWS SDK's credentials for a private bucket with GetObject and PutObject access under reviews/. Otherwise ZIPs stay in .data. Keep the same storage settings through a session.

## Tests and boundaries

`npm test` runs offline tests. With the default demo server running, `npm run smoke` uses Chrome and Linux util-linux script to run the dashboard and terminal together. It adds sample history.

This app is for a single trusted local machine. Keep it on loopback. Anyone with local access to the API can see sessions. Claims and submissions expire one hour after creation, but stored ZIPs, results and interrupted sessions are retained. A digest delivered with the script checks consistency only. A compromised server could replace both files. A public service would need user authentication, access controls, independent release signing, retention controls and usage limits.
