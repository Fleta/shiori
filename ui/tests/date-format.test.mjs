import { test } from "node:test";
import { equal } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const codes = ["en", "ja", "fr", "es", "pt", "ru", "vi", "zh-CN", "zh-HK", "zh-TW", "ko"];
const locales = Object.fromEntries(await Promise.all(codes.map(async (code) => [
  code,
  JSON.parse(await readFile(new URL(`../locales/${code}.json`, import.meta.url), "utf8")).ui,
])));
const i18nSource = await readFile(new URL("../js/i18n.js", import.meta.url), "utf8");
const formatSource = await readFile(new URL("../js/format.js", import.meta.url), "utf8");

async function setup() {
  const context = vm.createContext({ document: { documentElement: {} } });
  const i18n = new vm.SourceTextModule(i18nSource, { context });
  const format = new vm.SourceTextModule(formatSource, { context });
  const tauri = new vm.SyntheticModule(["invoke"], function () {
    this.setExport("invoke", async (command, args) => locales[args.code]);
  }, { context });
  await i18n.link(() => tauri);
  await format.link(() => i18n);
  await format.evaluate();
  return { loadLanguage: i18n.namespace.loadLanguage, ...format.namespace };
}

test("Japanese and Korean put the year first and the weekday last", async () => {
  const { loadLanguage, fullDate, shortDate, weekdayDate, withYear, dayMonth } = await setup();
  const today = new Date(2026, 11, 3);
  const lastYear = new Date(2024, 2, 5);
  const start = new Date(2026, 10, 30);
  const end = new Date(2026, 11, 6);
  const expected = {
    en: ["5 Mar 2024", "Thu 3 Dec", "Tue 5 Mar 2024", "30 Nov – 6 Dec 2026"],
    fr: ["5 mars 2024", "jeu. 3 déc.", "mar. 5 mars 2024", "30 nov. – 6 déc. 2026"],
    ja: ["2024年3月5日", "12月3日（木）", "2024年3月5日（火）", "2026年11月30日 – 12月6日"],
    ko: ["2024년 3월 5일", "12월 3일 (목)", "2024년 3월 5일 (화)", "2026년 11월 30일 – 12월 6일"],
    "zh-CN": ["3月5日 2024", "四 12月3日", "二 3月5日 2024", "11月30日 – 12月6日 2026"],
  };
  for (const [code, [full, thisYear, otherYear, range]] of Object.entries(expected)) {
    await loadLanguage(code);
    equal(fullDate(lastYear), full, code);
    equal(shortDate(today, today), dayMonth(today), code);
    equal(weekdayDate(today, today), thisYear, code);
    equal(weekdayDate(lastYear, today), otherYear, code);
    equal(withYear(`${dayMonth(start)} – ${dayMonth(end)}`, end), range, code);
  }
});

test("only Japanese and Korean change the date order", () => {
  for (const code of codes) {
    const changed = code === "ja" || code === "ko";
    for (const key of ["{date} {year}", "{weekday} {date}"]) {
      equal(locales[code][key] !== key, changed, `${code}: ${key}`);
    }
  }
});
