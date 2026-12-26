// Drives the real app in headless Chrome against the mock provider and captures
// what the player sees. Usage:
//   node test/ui-shot.mjs <scenario> <outfile> [sentence]
import puppeteer from "puppeteer-core";

const scenario = process.argv[2] || "s2_deepseek_500";
const outfile = process.argv[3] || `/tmp/shot-${scenario}.png`;
const sentence = process.argv[4] || "محمد جاب جون";
const base = process.env.APP_URL || "http://127.0.0.1:3000";

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--lang=ar-EG", "--font-render-hinting=none"],
});

const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 1000, deviceScaleFactor: 2 });
page.on("console", (m) => {
  const t = m.text();
  if (/process-text|SovereignEG|fallback/i.test(t)) console.log("[page]", t);
});

await page.goto(base, { waitUntil: "networkidle2", timeout: 60000 });

const old = {
  goals: 0, assists: 0, def_con: 0, normal_saves: 0, penalty_saves: 0,
  penalty_miss: 0, own_goal: 0, goal_cons: 0, clean_sheet: 1,
};
await page.evaluate(
  (stats, playersA, playersB) => {
    localStorage.clear();
    localStorage.setItem("kawera_players_a", JSON.stringify(playersA));
    localStorage.setItem("kawera_players_b", JSON.stringify(playersB));
    localStorage.setItem("kawera_match_status", "active");
    localStorage.setItem("kawera_capture_log", "[]");
    return stats;
  },
  old,
  [
    { id: "pa1", name: "محمد", stats: { ...old, goals: 1 } },
    { id: "pa2", name: "كريم", stats: { ...old } },
  ],
  [{ id: "pb1", name: "علي", stats: { ...old } }]
);

await page.reload({ waitUntil: "networkidle2", timeout: 60000 });
await page.waitForSelector("#manual-text-input", { timeout: 30000 });
await new Promise((r) => setTimeout(r, 1200));

await page.click("#manual-text-input");
await page.type("#manual-text-input", sentence, { delay: 20 });
await page.click("#manual-submit-button");

// Wait until the sentence leaves the queue (recorded, or failed after retries).
const settled = await page
  .waitForFunction(
    () => {
      const log = document.querySelector("#capture-log");
      if (!log) return false;
      const txt = log.textContent || "";
      return !txt.includes("بيتحلل") && !txt.includes("في الانتظار");
    },
    { timeout: 70000, polling: 500 }
  )
  .then(() => true)
  .catch(() => false);

await new Promise((r) => setTimeout(r, 1500));

const state = await page.evaluate(() => {
  const log = document.querySelector("#capture-log");
  return {
    log: log ? log.textContent.replace(/\s+/g, " ").trim().slice(0, 400) : null,
    goals: (() => {
      try {
        const a = JSON.parse(localStorage.getItem("kawera_players_a") || "[]");
        return a.map((p) => `${p.name}:${p.stats?.goals ?? 0}`).join(",");
      } catch {
        return null;
      }
    })(),
  };
});

await page.screenshot({ path: outfile, fullPage: false });

const el = await page.$("#capture-log");
if (el) {
  const elPath = outfile.replace(/\.png$/, "-log.png");
  await el.screenshot({ path: elPath });
  console.log(JSON.stringify({ scenario, settled, outfile, logShot: elPath, ...state }));
} else {
  console.log(JSON.stringify({ scenario, settled, outfile, ...state }));
}

await browser.close();
