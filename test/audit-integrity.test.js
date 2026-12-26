import { test } from "node:test";
import assert from "node:assert/strict";
import { auditDigest, inspectChain, genesis } from "../src/services/audit-integrity.js";
const secret = "test-only-key";
test("audit integrity detects edits, deletion, reordering and another tenant",async()=>{
  let previousDigest = genesis;
  const events = [1,2,3].map(sequence => {
    const event = { sequence, previousDigest, tenantId:"t1", action:"stock",
      changes:[{field:"stock",before:8,after:7}], occurredAt:new Date(0) };
    const digest = auditDigest(event,secret);
    previousDigest = digest;
    return {...event,digest};
  });
  const head={sequence:3,digest:previousDigest};
  assert.equal((await inspectChain(events,head,secret)).valid,true);
  for(const rows of [events.slice(0,2),[events[0],events[2]],
    [events[1],events[0],events[2]],
    [{...events[0],tenantId:"t2"},...events.slice(1)],
    [{...events[0],changes:[{field:"stock",before:8,after:1}]},...events.slice(1)]])
    assert.equal((await inspectChain(rows,head,secret)).valid,false);
});
