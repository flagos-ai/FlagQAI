import test from "node:test";
import assert from "node:assert/strict";
import { FlagQaiApiError } from "../../../packages/sdk/index.mjs";
import {
  DELIVERY_KEY,
  canRetryDelivery,
  deliveryWasObserved,
  readPendingDelivery,
  rebindPendingDelivery,
  recoverNativeSession,
} from "../src/state/agent-recovery.ts";
const reference = {
  id: "resource-1",
  backendId: "fixture",
  sessionId: "native-1",
  cwd: "/workspace",
};
test("recovery reuses a running native resource without opening a session or sending a message", async () => {
  let opened = 0;
  const resource = { ...reference, status: "running" };
  assert.equal(
    await recoverNativeSession(
      {
        getSession: async (id) => {
          assert.equal(id, reference.id);
          return resource;
        },
        openSession: async () => {
          opened++;
        },
      },
      reference,
      reference.cwd,
    ),
    resource,
  );
  assert.equal(opened, 0);
});
test("a missing resource resumes only the same durable conversation", async () => {
  let input;
  await recoverNativeSession(
    {
      getSession: async () => {
        throw new FlagQaiApiError(404, "not_found", "missing");
      },
      openSession: async (value) => {
        input = value;
        return { ...reference, id: "rebound" };
      },
    },
    reference,
    reference.cwd,
  );
  assert.deepEqual(input, {
    backendId: "fixture",
    cwd: "/workspace",
    sessionId: "native-1",
  });
});
test("outages and denied access never create a replacement conversation", async () => {
  for (const error of [
    new TypeError("offline"),
    new FlagQaiApiError(503, "offline", "offline"),
    new FlagQaiApiError(403, "denied", "denied"),
  ]) {
    await assert.rejects(
      recoverNativeSession(
        {
          getSession: async () => {
            throw error;
          },
          openSession: async () =>
            assert.fail("must not create another session"),
        },
        reference,
        reference.cwd,
      ),
      (problem) => problem === error,
    );
  }
  await assert.rejects(
    recoverNativeSession(
      {
        getSession: async () => assert.fail("foreign workspace"),
        openSession: async () => assert.fail("foreign workspace"),
      },
      reference,
      "/other",
    ),
    /another workspace/,
  );
});
test("uncertain delivery survives refresh with the exact original payload and ID", () => {
  const pending = {
    session: reference.id,
    clientMessageId: "original-id",
    text: "Question\n\n<workspace_controls>original snapshot</workspace_controls>",
    draft: "Question",
  };
  const disk = new Map([[DELIVERY_KEY, JSON.stringify(pending)]]);
  assert.deepEqual(
    readPendingDelivery({ getItem: (key) => disk.get(key) }),
    pending,
  );
  for (const value of [
    "broken JSON",
    "{}",
    JSON.stringify({ ...pending, clientMessageId: null }),
  ])
    assert.equal(readPendingDelivery({ getItem: () => value }), null);
  assert.equal(
    readPendingDelivery({
      getItem: () => {
        throw Error("disabled");
      },
    }),
    null,
  );
});
test("only a matching native user-message ID confirms a delivery; similar text and another resource cannot", () => {
  const pending = {
    session: "resource",
    clientMessageId: "request",
    text: "same question",
    draft: "same question",
  };
  assert.equal(
    deliveryWasObserved(pending, "resource", {
      type: "user.message",
      id: "request",
    }),
    true,
  );
  assert.equal(
    deliveryWasObserved(pending, "resource", {
      type: "user.message",
      id: "other",
      text: "same question",
    }),
    false,
  );
  assert.equal(
    deliveryWasObserved(pending, "other-resource", {
      type: "user.message",
      id: "request",
    }),
    false,
  );
  assert.equal(
    deliveryWasObserved(pending, "resource", {
      type: "assistant.message",
      id: "request",
    }),
    false,
  );
});

test("a restarted resource rebinds the original ID and immutable payload only within the same native conversation", () => {
  const pending = {
    session: reference.id,
    clientMessageId: "original-send",
    text: "QAOA question\n\n<workspace_controls>saved code</workspace_controls>",
    draft: "QAOA question",
    status: "not_received",
  };
  const current = { ...reference, id: "resource-after-restart" };
  const rebound = rebindPendingDelivery(pending, reference, current);
  assert.equal(rebound.session, current.id);
  assert.equal(rebound.clientMessageId, pending.clientMessageId);
  assert.equal(rebound.text, pending.text);
  assert.equal(rebound.draft, pending.draft);
  assert.equal(canRetryDelivery(rebound), false);
  assert.equal(pending.session, reference.id);
  for (const foreign of [
    { ...current, backendId: "other" },
    { ...current, sessionId: "other" },
    { ...current, cwd: "/other" },
  ])
    assert.equal(rebindPendingDelivery(pending, reference, foreign), pending);
  assert.equal(rebindPendingDelivery(pending, null, current), pending);
  assert.equal(
    rebindPendingDelivery(
      pending,
      { ...reference, id: "not-the-original" },
      current,
    ),
    pending,
  );
});

test("refresh rechecks negative delivery evidence and never trusts a saved retry flag", () => {
  const input = {
    session: reference.id,
    clientMessageId: "same-id",
    text: "original payload",
    draft: "original draft",
  };
  for (const status of ["not_received", "refused", "unconfirmed", "accepted"]) {
    const restored = readPendingDelivery({
      getItem: () =>
        JSON.stringify({
          ...input,
          status,
          reason: "old lookup",
          refused: "legacy flag",
          needsNewId: true,
        }),
    });
    assert.deepEqual(restored, input);
    assert.equal(canRetryDelivery(restored), false);
  }
  assert.equal(canRetryDelivery({ ...input, status: "not_received" }), true);
  assert.equal(canRetryDelivery({ ...input, status: "refused" }), true);
});

import { projectAgentKey } from "../src/state/agent-recovery.ts";
test("pending deliveries do not cross project or standalone boundaries", () => {
  const pending = { session: "s", clientMessageId: "m", draft: "private", text: "private" };
  const storage = { getItem: key => key === projectAgentKey(DELIVERY_KEY, "one") ? JSON.stringify(pending) : null };
  assert.deepEqual(readPendingDelivery(storage, "one"), pending);
  assert.equal(readPendingDelivery(storage, "two"), null);
  assert.equal(readPendingDelivery(storage), null);
});
test("recovering a reused service ID rejects a different native conversation", async () => {
  await assert.rejects(recoverNativeSession({
    getSession: async () => ({ ...reference, sessionId: "foreign" }),
    openSession: async () => assert.fail("must not replace a mismatched session"),
  }, reference, reference.cwd), /no longer matches/);
});

test("recovery checks the identity returned by a resume and reuses the winner of a concurrent rebind", async () => {
  const missing = new FlagQaiApiError(404, "session_not_found", "gone");
  const client = {
    getSession: async id => {
      if (id === reference.id) throw missing;
      assert.equal(id, "winner");
      return { ...reference, id };
    },
    openSession: async () => ({ ...reference, sessionId: "different" }),
  };
  await assert.rejects(recoverNativeSession(client, reference, reference.cwd), /does not match/);
  const resumed = await recoverNativeSession({
    ...client,
    openSession: async () => { throw new FlagQaiApiError(409, "session_already_active", "busy"); },
    listSessions: async () => [
      { ...reference, cwd: "/elsewhere", availability: "active", resourceId: "foreign" },
      { ...reference, availability: "active", resourceId: "winner" },
    ],
  }, reference, reference.cwd);
  assert.equal(resumed.id, "winner");
});
