import test from "node:test";
import assert from "node:assert/strict";

import {
  events,
  isStandaloneBrowserComplete,
  onEvent,
  onRequest,
  onResponse,
} from "../browser-phase.middleware.mjs";

const marker = '::browser-complete{title="Blocked GitHub banner upload"}';

function message(text, phase = "final_answer") {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    status: "completed",
    phase,
    content: [
      {
        type: "output_text",
        text,
        annotations: [],
      },
    ],
  };
}

function outputItemDone(item) {
  return {
    type: "response.output_item.done",
    output_index: 0,
    item,
  };
}

function responseCompleted(items) {
  return {
    type: "response.completed",
    response: {
      id: "resp_1",
      object: "response",
      status: "completed",
      output: items,
    },
  };
}

function context() {
  return { protocol: "responses", state: {} };
}

test("watches the two Responses events that carry message items", () => {
  assert.deepEqual(events, [
    "response.output_item.done",
    "response.completed",
  ]);
});

test("recognizes only a standalone browser-complete directive", () => {
  assert.equal(isStandaloneBrowserComplete(message(marker)), true);
  assert.equal(isStandaloneBrowserComplete(message(`  ${marker}\n`)), true);
  assert.equal(
    isStandaloneBrowserComplete(message(`${marker}\nDone.`)),
    false,
  );
  assert.equal(
    isStandaloneBrowserComplete(message(`Finished.\n${marker}`)),
    false,
  );
  assert.equal(isStandaloneBrowserComplete(message("Done.")), false);
  assert.equal(
    isStandaloneBrowserComplete({
      ...message(marker),
      role: "user",
    }),
    false,
  );
});

test("sets phase commentary on a streamed standalone directive", () => {
  const event = outputItemDone(message(marker));
  assert.equal(
    onEvent(event, context()),
    event,
  );
  assert.equal(event.item.phase, "commentary");
  assert.equal(
    event.item.content[0].text,
    marker,
  );
});

test("leaves a directive followed by prose as the final answer", () => {
  const event = outputItemDone(message(`${marker}\nDone.`));
  assert.equal(onEvent(event, context()), undefined);
  assert.equal(event.item.phase, "final_answer");
});

test("sets phase commentary in a completed response", () => {
  const event = responseCompleted([
    {
      id: "rs_1",
      type: "reasoning",
      status: "completed",
      summary: [],
    },
    message(marker),
  ]);

  assert.equal(
    onEvent(event, context()),
    event,
  );
  assert.equal(event.response.end_turn, false);
  assert.equal(event.response.output[1].phase, "commentary");
});

test("sets phase commentary in a non-streamed response", () => {
  const body = {
    id: "resp_1",
    object: "response",
    status: "completed",
    output: [message(marker)],
  };

  assert.equal(
    onResponse(body, context()),
    body,
  );
  assert.equal(body.end_turn, false);
  assert.equal(body.output[0].phase, "commentary");
});

test("leaves non-Responses replies untouched", () => {
  const body = {
    id: "resp_1",
    object: "response",
    status: "completed",
    output: [message(marker)],
  };

  assert.equal(onResponse(body, { protocol: "chat" }), undefined);
  assert.equal(body.output[0].phase, "final_answer");
});

test("does not rewrite ordinary final answers", () => {
  const event = outputItemDone(message("Done."));
  assert.equal(onEvent(event, context()), undefined);
  assert.equal(event.item.phase, "final_answer");
});

test("rewriting is idempotent, so a reply seen twice is still one rewrite", () => {
  const item = message(marker);
  assert.equal(rewriteCount(onEvent(outputItemDone(item), context())), 1);
  assert.equal(rewriteCount(onEvent(outputItemDone(item), context())), 0);

  const body = {
    id: "resp_1",
    object: "response",
    status: "completed",
    output: [message(marker)],
  };
  assert.equal(rewriteCount(onResponse(body, context())), 1);
  assert.equal(rewriteCount(onResponse(body, context())), 0);
});

function rewriteCount(result) {
  if (!result) return 0;
  const output =
    result.type === "response.completed"
      ? result.response.output
      : result.output || [result.item];
  return output.filter((item) => item.phase === "commentary").length;
}

test("completed event requests continuation even for an already rewritten item", () => {
  const item = message(marker);
  const ctx = context();
  const done = onEvent(outputItemDone(item), ctx);
  assert.equal(done.item.end_turn, undefined);
  const event = responseCompleted([item]);
  event.response.end_turn = true;
  assert.equal(onEvent(event, ctx), event);
  assert.equal(event.response.end_turn, false);
  assert.equal(onEvent(event, ctx), undefined);
});

test("preserves turn decisions for mixed output and unfinished responses", () => {
  for (const other of [message("Done"), { type: "function_call" }, { type: "custom_tool_call" }]) {
    for (const items of [[other, message(marker)], [message(marker), other]]) {
      const event = responseCompleted(items);
      event.response.end_turn = true;
      onEvent(event, context());
      assert.equal(event.response.end_turn, true);
    }
  }
  for (const status of ["incomplete", "failed", "cancelled"]) {
    const body = { status, output: [message(marker)] };
    onResponse(body, context());
    assert.equal(body.end_turn, undefined);
  }
});

test("does not request another turn for consecutive markers without new work", () => {
  const ctx = context();
  const input = [message(marker, "commentary"), { type: "reasoning" }];
  onRequest({ input }, ctx);
  const event = responseCompleted([message(marker)]);
  onEvent(event, ctx);
  assert.equal(event.response.output[0].phase, "commentary");
  assert.equal(event.response.end_turn, undefined);
  for (const next of [{ type: "function_call_output" }, { type: "message", role: "user" }]) {
    const fresh = context();
    onRequest({ input: [...input, next] }, fresh);
    const body = { output: [message(marker)] };
    onResponse(body, fresh);
    assert.equal(body.end_turn, false);
  }
});
