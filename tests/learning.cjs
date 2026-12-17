// Run with Node and Playwright Chromium. All website requests use local fixtures.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.PW_PATH || "playwright");
const dir = path.resolve(__dirname, "..");

const pageHTML = `
<!doctype html><meta charset="utf-8">
<style>article {padding:6px} video {width:110px;height:34px}</style>
<main>
  <article id="automatic"><header>New <span data-testid="sponsoredBadgeV4"></span></header>One</article>
  <article id="same"><div data-testid="sponsoredBadgeV4">Another</div></article>
  <article id="newLabel"><header>Jane <span>Paid promotion</span></header>Two</article>
  <article id="newLabel2"><header>Different <span>Paid promotion</span></header>Three</article>
  <article id="normal"><header><a href="/same">@same</a></header>
    <div data-testid="tweetText"><span data-testid="sponsoredBadgeV4">Paid promotion</span></div>
    <video></video></article>
  <article id="quote"><div data-testid="quoteTweet"><header><span>Paid promotion</span></header></div></article>
  <article id="manual"><header><a href="/same">@same</a><span>Patrocínio especial</span></header>News<video></video></article>
  <article id="otherManual"><header>Else <span>Patrocínio especial</span></header>Video</article>
  <article id="weak"><div data-slot="campaignLabel">Offer</div></article>
  <article id="weak2"><div data-slot="campaignLabel">More</div></article>
  <article id="single"><a href="/same/status/98765">Jane</a><div data-testid="tweetText">Test offer</div></article>
  <article id="another"><a href="/same/status/12345">Jane</a><div data-testid="tweetText">Test offer</div></article>
  <article id="copy"><header><a href="/same">@same</a></header><div data-testid="tweetText">Unmarked video promotion</div></article>
  <article id="copyRepeat"><header><a href="/same">@same</a></header><div data-testid="tweetText">Unmarked video promotion</div></article>
  <div data-testid="cellInnerDiv"><article id="thread1"><header>Normal</header>Reply</article>
    <article id="thread2"><header>Normal</header>Something else</article></div>
</main>
`;

async function checkTimelineSpacing(page, popup) {
  await page.evaluate(() => {
    // Model a virtual list that keeps its last known height for unmounted
    // rows. Some layouts measure the row, others measure its inner wrapper.
    for (const indexed of [true, false]) {
      const list = document.createElement(indexed ? "ul" : "div");
      list.className = "timeline";
      list.style.cssText = "position:relative;height:600px;list-style:none";
      const tag = indexed ? "li" : "div";
      list.innerHTML = ["Before", "Offer", "After"].map((text, i) =>
        `<${tag} ${indexed ? `data-index="${i}"` : 'data-testid="cellInnerDiv"'}
          style="position:absolute;top:0;width:100%;transform:translateY(${[0, 100, 480][i]}px)">
          <div style="min-height:${i === 1 ? 380 : 100}px"><article><header>${text}</header></article></div>
        </${tag}>`).join("");
      document.querySelector("main").append(list);
      const [, ad, after] = list.children;
      new ResizeObserver(([entry]) => {
        const height = entry.borderBoxSize[0].blockSize;
        if (height > 0) after.style.transform = `translateY(${100 + height}px)`;
      }).observe(indexed ? ad.firstElementChild : ad);
    }
  });
  const spacing = hidden => page.waitForFunction(hidden => {
    const lists = [...document.querySelectorAll(".timeline")];
    return lists.length === 2 && lists.every(list => {
      const [before, ad, after] = list.children;
      const gap = after.getBoundingClientRect().top - before.getBoundingClientRect().bottom;
      const visible = !!ad.querySelector("article").getClientRects().length;
      return hidden ? !visible && gap >= 0 && gap <= 1 : visible && gap === 380;
    });
  }, hidden);
  const label = text => page.locator(".timeline > :nth-child(2) header").evaluateAll(
    (headers, text) => headers.forEach(header => header.textContent = text), text);
  await spacing(false);
  await label("Anúncio");
  await spacing(true);
  await popup.locator("#posts").uncheck();
  await spacing(false);
  await popup.locator("#posts").check();
  await spacing(true);
  await label("Ordinary post");
  await spacing(false);
  console.log("PASS virtual timeline spacing, filter toggle and row reuse");
}

async function run() {
  const context = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    headless: true,
    args: ["--load-extension=" + dir, "--disable-extensions-except=" + dir]
  });
  try {
    const errors = [];
    context.on("weberror", event => errors.push(event.error().message));
    await context.route(/^https?:/, route => route.fulfill({ contentType: "text/html;charset=utf-8", body: pageHTML }));
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    assert.equal(await worker.evaluate(() => chrome.contextMenus.onClicked.hasListener(onMenuClick)), true);
    const popup = await context.newPage();
    await popup.goto(new URL("popup.html", worker.url()).href);
    await popup.locator("summary").click();
    const tabs = [await context.newPage(), await context.newPage()];
    const [page, second] = tabs;
    for (const tab of [page, second, popup]) tab.setDefaultTimeout(4000);
    await Promise.all([page.goto("https://x.com/home"), second.goto("https://twitter.com/home")]);
    const check = async (tab, hidden, shown) => {
      await tab.waitForFunction(({ hidden, shown }) => {
        const visible = id => !!document.getElementById(id).getClientRects().length;
        return hidden.every(id => !visible(id)) && shown.every(visible);
      }, { hidden, shown }).catch(() => {throw Error(JSON.stringify({ hidden, shown }));});
    };
    const storage = () => popup.evaluate(() => chrome.storage.local.get(null));
    const removed = async label => {
      await popup.locator("li").filter({hasText: label}).getByRole("button").click();
    };
    // Playwright cannot pick a native browser menu item. Route its callback
    // through the installed service worker after a trusted right-click.
    const choose = () => worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      await onMenuClick({ menuItemId: "clearfeed-block", frameId: 0 }, tab);
    });
    const rightClick = async selector => {
      await page.bringToFront();
      await page.locator(selector).click({button: "right"});
    };
    const block = async selector => {
      await rightClick(selector);
      await choose();
    };
    const initial = ["automatic", "same", "newLabel", "newLabel2"];
    const regular = ["manual", "normal", "quote", "weak", "single", "another", "copy", "thread1"];
    for (const tab of tabs) await check(tab, initial, regular);
    assert.equal((await storage()).rules.length, 2);
    console.log("PASS automatic filters, deduplication and protected content");
    await removed("sponsoredBadgeV4");
    await page.reload();
    for (const tab of tabs) await check(tab, ["newLabel"], ["automatic", "same"]);
    assert.equal((await storage()).rules.length, 1);
    await block("#automatic");
    await check(second, initial, regular);
    console.log("PASS removal survives refresh and manual reinstatement works");

    await block("#manual video");
    for (const tab of tabs) await check(tab, ["manual", "otherManual"], ["normal", "quote"]);
    const toast = page.locator('html > div[style*="2147483647"]');
    const rect = await toast.boundingBox();
    await page.mouse.click(rect.x + rect.width - 34, rect.y + rect.height / 2);
    await check(second, [], ["manual", "otherManual"]);
    console.log("PASS video selection, reusable Portuguese label and in-page Undo");
    await block("#weak div");
    await second.reload();
    await check(second, ["weak", "weak2"], ["normal", "quote"]);
    await page.evaluate(() => document.querySelector("#weak div").removeAttribute("data-slot"));
    await check(page, ["weak2"], ["weak"]);
    await removed("campaignLabel");
    await check(second, [], ["weak", "weak2"]);
    console.log("PASS new layout marker, recycled rows, popup Undo and persistence");

    await block("#single");
    await check(second, ["single"], ["another", "normal"]);
    await block("#copy");
    await check(second, ["copy", "copyRepeat"], ["normal", "another"]);
    await block("#thread2");
    await check(page, ["thread2"], ["thread1"]);
    const data = JSON.stringify(await storage());
    for (const raw of ["Test offer", "Unmarked video", "/same/status/", "@same", "Something else"]) {
      assert.equal(data.includes(raw), false);
    }
    console.log("PASS exact-post fallbacks, independent thread rows and local data minimization");
    await rightClick("#another");
    await page.evaluate(() => document.querySelector("#another a").href = "/same/status/67890");
    await choose();
    await check(page, [], ["another"]);
    await popup.locator("#learn").uncheck();
    await page.evaluate(() => document.querySelector("main").insertAdjacentHTML("beforeend",
      '<article id="late"><header><span>Sponsored listing</span></header>Late</article>'));
    await check(page, ["newLabel"], ["late"]);
    await popup.locator("#learn").check();
    await check(page, ["late"], ["normal"]);
    await popup.locator("#posts").uncheck();
    await check(page, [], [...initial, "single", "late", "copy"]);
    await popup.locator("#posts").check();
    await check(page, [...initial, "single", "late", "copy"], ["normal"]);
    console.log("PASS stale click, automatic learning switch and category switch");
    await page.evaluate(() => document.querySelector("main").insertAdjacentHTML("beforeend",
      '<article id="proof"><header><div data-testid="promoLabel">Anúncio</div></header>Paid</article>' +
      '<article id="variant"><div data-testid="promoLabel">Variant</div></article>' +
      '<article id="flagged" data-ad-id="SECRET-TRACKER">Example</article>' +
      '<article id="flagOff" data-is-ad="false">Ordinary</article>'));
    await check(page, ["proof", "variant", "flagged"], ["flagOff"]);
    assert.equal(JSON.stringify(await storage()).includes("SECRET-TRACKER"), false);
    await page.evaluate(() => document.querySelector("#flagged").removeAttribute("data-ad-id"));
    await check(page, [], ["flagged"]);
    await removed("promoLabel");
    await check(page, ["proof"], ["variant"]);
    console.log("PASS learning from a known ad, marker removal and tracking ID exclusion");
    await popup.locator("#learn").uncheck();
    await page.evaluate(() => document.querySelector("main").insertAdjacentHTML("beforeend",
      '<article id="footer"><footer>Anúncio</footer>Footnote</article>' +
      '<article id="likeFooter"><footer>Anúncio</footer>Another</article>' +
      '<div id="trend" data-testid="trend"><span data-slot="campaignLabel">Trend</span></div>'));
    await block("#footer");
    await check(page, ["likeFooter"], ["normal"]);
    await block("#trend");
    await check(page, ["trend"], ["weak2"]);
    await popup.locator("#extras").uncheck();
    await check(page, ["footer"], ["trend", "weak2"]);
    console.log("PASS manual learning while paused and independent ad categories");
    await checkTimelineSpacing(page, popup);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
