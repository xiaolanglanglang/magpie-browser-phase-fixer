import test from "node:test";
import assert from "node:assert/strict";

import {
  events,
  isStandaloneBrowserComplete,
  onEvent,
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

function captureLogs(fn) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    fn();
  } finally {
    console.log = original;
  }
  return lines;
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

test("writes one marker for a streamed rewrite", () => {
  const ctx = context();
  const lines = captureLogs(() => {
    onEvent(outputItemDone(message(marker)), ctx);
    onEvent(responseCompleted([message(marker)]), ctx);
  });

  assert.deepEqual(lines, ["BROWSER_PHASE_REWRITE_OK id=msg_1"]);
});

test("writes a marker for a non-streamed rewrite", () => {
  const body = {
    id: "resp_1",
    object: "response",
    status: "completed",
    output: [message(marker)],
  };

  const lines = captureLogs(() => {
    onResponse(body, context());
  });

  assert.deepEqual(lines, ["BROWSER_PHASE_REWRITE_OK id=msg_1"]);
});

test("does not write a marker for an ordinary final answer", () => {
  const event = outputItemDone(message("Done."));
  const lines = captureLogs(() => {
    onEvent(event, context());
  });

  assert.deepEqual(lines, []);
});
