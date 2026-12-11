import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onResponse as middlewareResponse } from "../browser-phase.middleware.mjs";
import { parseScript } from "../lib/state.mjs";

// The hook writes its snapshot where the page reads it; in tests that is a
// temp file, set before the hook module is loaded.
const root = mkdtempSync(join(tmpdir(), "magpie-bps-hook-"));
const snapshotFile = join(root, "stats.js");
process.env.MAGPIE_BPS_SNAPSHOT = snapshotFile;
const { isRewrittenReply, onResponse: hookResponse } = await import(
  "../gateway.hooks.mjs"
);
// The hook writes its snapshot when it loads, as it does in magpie.
const readCount = () => parseScript(readFileSync(snapshotFile, "utf8"))?.n ?? 0;
test.after(() => rmSync(root, { recursive: true, force: true }));

const marker = '::browser-complete{title="Done"}';

function reply(phase = "final_answer") {
  return {
    id: "resp_1",
    object: "response",
    status: "completed",
    output: [
      {
        id: "msg_1",
        type: "message",
        role: "assistant",
        status: "completed",
        phase,
        content: [{ type: "output_text", text: marker, annotations: [] }],
      },
    ],
  };
}

test("a reply counts only once the middleware has rewritten it", () => {
  const body = reply();
  assert.equal(isRewrittenReply(body), false);

  middlewareResponse(body, { protocol: "responses", state: {} });
  assert.equal(body.output[0].phase, "commentary");
  assert.equal(isRewrittenReply(body), true);
});

test("prose after the directive is not a rewrite", () => {
  const body = reply();
  body.output[0].content[0].text = `${marker}\nDone.`;
  middlewareResponse(body, { protocol: "responses", state: {} });
  assert.equal(body.output[0].phase, "final_answer");
  assert.equal(isRewrittenReply(body), false);
});

test("the hook writes a rewritten reply to the snapshot", async () => {
  const before = readCount();

  const body = reply();
  middlewareResponse(body, { protocol: "responses", state: {} });
  await hookResponse(body, { protocol: "responses" });

  assert.equal(readCount(), before + 1);
});

test("the hook leaves a reply the middleware didn't rewrite alone", async () => {
  const before = readCount();
  await hookResponse(reply(), { protocol: "responses" });
  assert.equal(readCount(), before);
});
