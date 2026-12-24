import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_WELCOME, isMorning, morningText, spokenTime, withAddress } from "../src/assistant/startup-greeting.js";

test("welcome line uses the owner's name, or drops it cleanly", () => {
  assert.match(withAddress(DEFAULT_WELCOME, "sir"), /^Welcome home, sir\. Our services/);
  assert.match(withAddress(DEFAULT_WELCOME, ""), /^Welcome home\. Our services/);
});

test("times are spoken in words", () => {
  assert.equal(spokenTime(new Date(2026, 11, 24, 7, 0)), "seven o'clock in the morning");
  assert.equal(spokenTime(new Date(2026, 11, 24, 7, 5)), "seven oh five in the morning");
  assert.equal(spokenTime(new Date(2026, 11, 24, 7, 25)), "seven twenty-five in the morning");
  assert.equal(spokenTime(new Date(2026, 11, 24, 0, 40)), "twelve forty in the morning");
  assert.equal(spokenTime(new Date(2026, 11, 24, 13, 30)), "one thirty in the afternoon");
});

test("morning window", () => {
  assert.equal(isMorning(new Date(2026, 11, 24, 7)), true);
  assert.equal(isMorning(new Date(2026, 11, 24, 4)), false);
  assert.equal(isMorning(new Date(2026, 11, 24, 12)), false);
});

test("morning briefing reads headlines, weather and the time", () => {
  const text = morningText({
    address: "sir",
    topic: "technology",
    headlines: [
      { source: "BBC News", title: "New chip announced - BBC News" },
      { source: "The Verge", title: "A phone that folds twice!" }
    ],
    weather: { place: "London", conditions: "Light rain", temperature: 7.6, high: 10.2, low: 3.9, rainChance: 60 },
    now: new Date(2026, 11, 24, 7, 25)
  });
  assert.equal(
    text,
    "Good morning, sir. We have some headlines for your daily review, under technology top headlines. From BBC News: New chip announced. From The Verge: A phone that folds twice. The weather in London is light rain, 8 degrees, with a high of 10 degrees and a low of 4 degrees, and a 60 percent chance of rain. Also, it's seven twenty-five in the morning, and I hope you have a good day."
  );
  const bare = morningText({ address: "sir", topic: "technology", headlines: [], weather: null, now: new Date(2026, 11, 24, 8, 0) });
  assert.match(bare, /couldn't reach the technology headlines/);
  assert.doesNotMatch(bare, /weather/);
  const home = morningText({ address: "sir", topic: "technology", headlines: [], weather: { place: "Home", conditions: "Clear", temperature: 5 }, now: new Date(2026, 11, 24, 8, 0) });
  assert.match(home, /The weather at home is clear, 5 degrees\./);
});
