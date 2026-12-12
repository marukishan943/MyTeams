// Renders field_tracking_web.html into one PNG per screen (design previews).
// node geo_rnd/design/render.js <out-dir>
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const out = process.argv[2] || __dirname;
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  await p.goto('file://' + path.join(__dirname, 'field_tracking_web.html'));
  await p.waitForTimeout(400);
  for (const [id, name] of [['s1', 'live_map'], ['s2', 'day_route'], ['s3', 'attendance']]) {
    await p.locator('#' + id).screenshot({ path: path.join(out, `field_tracking_${name}.png`) });
  }
  await b.close();
})();
