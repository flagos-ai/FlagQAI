import test from "node:test";
import assert from "node:assert/strict";
import { budgetMeters, budgetPercent, elapsedMs, tokenCount, usageCost } from "../src/state/task-usage.ts";

test("elapsed time uses native boundaries and stops on interrupted replay", () => {
  const task = {turn: 1, startedAt: 1000};
  assert.equal(elapsedMs(task, true, 2125), 1125);
  assert.equal(elapsedMs({...task, endedAt: 1150}, false, 99999), 150);
  assert.equal(elapsedMs({...task, endedAt: 1000}, true, 2150), 0);
  assert.equal(elapsedMs({...task, outcome: "interrupted"}, true, 2000), undefined);
  assert.equal(elapsedMs({...task, endedAt: 999}, false, 2000), undefined);
  assert.equal(elapsedMs(task, false, 2000), undefined);
});

test("billable token counts include cache and distinguish missing values from zero", () => {
  assert.equal(tokenCount({input: 700, output: 200, cacheRead: 100, cacheWrite: 50}, "en"), "1,050 tokens");
  assert.equal(tokenCount({input: 0, output: 0}, "en"), "0 tokens");
  assert.equal(tokenCount({input: 1}, "en"), "—");
  assert.equal(tokenCount({input: 1, output: 2, cacheRead: -1}, "en"), "—");
});

test("charge formatting preserves currency and provenance, including small and zero charges", () => {
  const cost = {source:"backend", currency:"USD", amount:0.000002};
  assert.equal(usageCost(cost, "en"), "USD 0.000002");
  assert.equal(usageCost({...cost, amount:0}, "en"), "USD 0");
  assert.equal(usageCost({source:"estimate",currency:"CNY",amount:0.317}, "zh-CN"), "≈ CNY 0.317");
  assert.equal(usageCost(undefined, "en"), undefined);
  assert.equal(usageCost({...cost, amount:NaN}, "en"), undefined);
  assert.equal(usageCost({...cost, source:"unknown"}, "en"), undefined);
});

test("token and monetary limits report independently, including overshoot and estimates", () => {
  const budget = { limits: {tokens:1000, amount:1, currency:"CNY"}, state:"warning", ratio:0.8 };
  const usage = {input:600, output:150, cacheRead:30, cacheWrite:20, cost:{source:"estimate", currency:"CNY", amount:0.25}};
  const [tokens, cost] = budgetMeters(budget, usage);
  assert.deepEqual([tokens.used, tokens.ratio, tokens.level], [800, 0.8, "warning"]);
  assert.deepEqual([cost.estimated, cost.ratio, cost.level], [true, 0.25, "normal"]);
  const [over, zero] = budgetMeters(budget, {...usage, input:1050, cost:{...usage.cost, amount:0}});
  assert.deepEqual([over.ratio, over.level, zero.ratio], [1.25, "limit", 0]);
});

test("missing or incompatible samples never imply a zero budget reading", () => {
  const budget = {limits:{tokens:1000, amount:1, currency:"USD"}, state:"tracking"};
  for (const usage of [undefined, {input:30, cost:{source:"backend", currency:"CNY", amount:2}},
    {input:1, output:-1, cost:{source:"unknown", currency:"USD", amount:1}}]) {
    assert.deepEqual(budgetMeters(budget, usage).map(m => m.level), ["unknown","unknown"]);
  }
  const blocked = {...budget, tokensUnavailable:true, costUnavailable:true};
  assert.deepEqual(budgetMeters(blocked, {input:0, output:0, cost:{source:"backend", currency:"USD", amount:0}})
    .map(m => m.ratio), [undefined, undefined]);
});

test("whole percentages stay accurate without early threshold alerts", () => {
  assert.equal(budgetPercent(0.29), 29);
  assert.equal(budgetPercent(0.8 - Number.EPSILON), 79);
  assert.equal(budgetPercent(1 - Number.EPSILON), 99);
  assert.equal(budgetPercent(1.25), 125);
});

test("the wall clock can warn while billing data is still missing", () => {
  const budget = {limits:{seconds:10,tokens:1000}, elapsedMs:8025};
  const [tokens,time] = budgetMeters(budget);
  assert.equal(tokens.level,"unknown");
  assert.equal(time.used,8.025);
  assert.equal(time.level,"warning");
  assert.equal(budgetMeters({...budget,elapsedMs:10000})[1].level,"limit");
});
