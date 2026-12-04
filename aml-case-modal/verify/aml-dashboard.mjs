import { chromium } from 'playwright';

/**
 * APP-17691: the AML dashboard in player details.
 *
 * Reached from Menu, SG / AML, AML Dashboard. The score-card's arithmetic has its
 * own test (verify/aml-risk.mjs); this is the screen: that the risk is on the
 * first view, that an override moves the total and says so, and that the
 * dashboard and the case panel never share the stage.
 */
const BASE = process.env.BASE ?? 'http://localhost:4200';
const SHOTS = process.env.SHOTS;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()));

let failed = 0;
const check = (label, ok, detail) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${!ok && detail !== undefined ? ` -> ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  if (!ok) failed++;
};
const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

const dash = page.locator('aml-dashboard');
const panel = page.locator('aml-case-modal');
const dialog = page.locator('score-override-dialog');
const menuButton = page.locator('player-header .ph__action', { hasText: 'Menu' });
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const total = async () => Number((await text('aml-dashboard .risk__score')).replace(/,/g, ''));
const row = (name) => page.locator('aml-dashboard .tbl--score tbody tr', { hasText: name }).first();

console.log('\nGetting there');
await page.goto(`${BASE}/?state=02`, { waitUntil: 'networkidle' });
await page.waitForTimeout(400);
check('the dashboard is not on the page until it is asked for', (await dash.count()) === 0);
check('the case panel is up', (await panel.count()) === 1);
await menuButton.click();
await page.locator('player-menu').getByRole('button', { name: 'AML Dashboard' }).click();
await page.waitForTimeout(600);
check('Menu, AML Dashboard shows the dashboard', await dash.isVisible());
check('and the case panel steps down to its bar', (await panel.count()) === 0 && (await page.locator('minimised-bar').count()) === 1);
check('the URL says so', new URL(page.url()).searchParams.get('section') === 'aml-risks');
check('focus is in the dashboard', await page.evaluate(() => !!document.activeElement?.closest('aml-dashboard')));

console.log('\nFirst view (requirement 1)');
const first = await page.evaluate(() => {
  const r = (sel) => document.querySelector(sel)?.getBoundingClientRect();
  return { score: r('aml-dashboard .risk__score'), band: r('aml-dashboard .risk__band'), caseBox: r('aml-dashboard .case'), why: r('aml-dashboard .why'), h: innerHeight };
});
check('the rating, the score and the active case are above the fold',
  first.score.bottom < first.h && first.band.bottom < first.h && first.caseBox.bottom < first.h && first.why.bottom < first.h, first);
check('the active case is one line of text with one link, not a second Open case button',
  /^Active case #AML-1042 · \w+ · opened \d{2} \w{3} \d{4}$/.test((await text('aml-dashboard .case')).replace(/\s+/g, ' ').trim()) &&
  (await page.locator('aml-dashboard').getByRole('button', { name: 'Open case', exact: true }).count()) === 0);
check('the card says how far the next band is', (await text('aml-dashboard .risk__next')) === '25 points to Critical');

console.log('\nWhat is adding points');
const secRows = (await page.locator('aml-dashboard .secs li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
check('all six sections and what each adds, with nothing to expand', secRows.join('|') === 'Profile 100|Payments 25|Jurisdiction 0|Affordability 20|Product risk 10|Activity / Behaviour 20' &&
  (await page.locator('aml-dashboard .why__more').count()) === 0, secRows);
check('the section totals add up to the score', secRows.map((r) => +r.split(' ').pop()).reduce((a, b) => a + b, 0) === 175);
await page.locator('aml-dashboard .secs__btn', { hasText: 'Profile' }).click();
await page.waitForTimeout(350);
const popRows = (await page.locator('.pop--drivers .drivers--all li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
check('a section opens a popover with every one of its fields, scoring or not',
  (await text('.pop--drivers .pop__head')).replace(/\s+/g, ' ') === 'Profile 100 points' && popRows.length === 8 &&
  popRows.includes('Linked account (similar details) 50') && popRows.includes('Occupation associated with risk Override 50') && popRows.includes('Domestic PEP 0 of 75'), popRows);
check('focus goes to the first field in it', await page.evaluate(() => document.activeElement?.textContent.trim() === 'Linked account (household link)'));
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
check('Escape closes it and returns to the section', (await page.locator('.pop--drivers').count()) === 0 &&
  await page.evaluate(() => document.activeElement?.classList.contains('secs__btn')));
await page.locator('aml-dashboard .secs__btn', { hasText: 'Payments' }).click();
await page.waitForTimeout(350);
await page.locator('.pop--drivers .text-btn', { hasText: 'PAR link' }).click();
await page.waitForTimeout(700);
const landed = await page.evaluate(() => {
  const row = document.getElementById('score-par-link').getBoundingClientRect();
  const box = document.querySelector('aml-dashboard').getBoundingClientRect();
  return { inView: row.top >= box.top && row.bottom <= box.bottom, focus: document.activeElement?.getAttribute('aria-label') };
});
check('a field in the list goes to its row, with focus on its Override', landed.inView && landed.focus === 'Override: PAR link', landed);
await dash.evaluate((el) => el.scrollTo(0, 0));
await page.waitForTimeout(200);
check('175 points is High risk', (await total()) === 175 && (await text('aml-dashboard .risk__band')) === 'High risk');
check('the four bands and their ranges are printed',
  (await page.locator('aml-dashboard .scale__key').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join('|') ===
    'Low risk 0–49|Medium risk 50–99|High risk 100–199|Critical 200+');
const marker = await page.evaluate(() => {
  const m = document.querySelector('aml-dashboard .scale__marker').getBoundingClientRect();
  const seg = document.querySelector('aml-dashboard .scale__seg.is-current').getBoundingClientRect();
  return { x: m.left + m.width / 2, from: seg.left, to: seg.right, band: document.querySelector('aml-dashboard .scale__seg.is-current').dataset.band };
});
check('the marker sits inside the High band', marker.band === 'high' && marker.x >= marker.from && marker.x <= marker.to, marker);
const bar = await page.evaluate(() => {
  const segs = [...document.querySelectorAll('aml-dashboard .scale__seg')];
  const keys = [...document.querySelectorAll('aml-dashboard .scale__key')];
  const unit = segs[0].getBoundingClientRect().width;
  return {
    widths: segs.map((seg) => +(seg.getBoundingClientRect().width / unit).toFixed(2)),
    filled: segs.map((seg) => +(seg.firstElementChild.getBoundingClientRect().width / seg.getBoundingClientRect().width).toFixed(2)),
    inks: segs.map((seg) => getComputedStyle(seg.firstElementChild).backgroundColor),
    keys: keys.map((key, i) => Math.abs(key.getBoundingClientRect().left - segs[i].getBoundingClientRect().left) <= 1),
  };
});
check('the bands are as wide as their point ranges: High twice Low, Critical a cap',
  bar.widths.join() === '1,1,2,1' && bar.keys.every(Boolean), bar);
check('the fill starts at 0: Low and Medium are full under a High rating, each in its own colour',
  bar.filled[0] === 1 && bar.filled[1] === 1 && bar.filled[2] === 0.75 && bar.filled[3] === 0 && new Set(bar.inks.slice(0, 3)).size === 3, bar);
check('the scale has one spoken sentence', ((await page.locator('aml-dashboard .scale').getAttribute('aria-label')) ?? '').startsWith('175 points, High risk.'));
const doc = page.locator('aml-dashboard .ad__doc');
{
  const refresh = page.getByRole('button', { name: 'Refresh dashboard' });
  const box = await refresh.boundingBox();
  await refresh.click();
  await page.waitForTimeout(60);
  const turning = await refresh.evaluate((el) => el.classList.contains('is-spinning'));
  await page.waitForTimeout(700);
  check('Refresh is the table\'s 32px square, turns once and says so',
    box?.width === 32 && box?.height === 32 && turning &&
    !(await refresh.evaluate((el) => el.classList.contains('is-spinning'))) &&
    (await text('aml-dashboard .ad__head [role=status]')) === 'Dashboard refreshed', { box, turning });
}
check('the documentation link opens a new tab, safely',
  (await doc.getAttribute('target')) === '_blank' && ((await doc.getAttribute('rel')) ?? '').includes('noopener'));
check('Create AML case is not offered while a case is active (one open case per player)',
  (await page.getByRole('button', { name: 'Create AML case' }).count()) === 0);
await shot('dash-overview');

console.log('\nLayout');
const edges = await page.evaluate(() => {
  const r = (sel) => document.querySelector(sel).getBoundingClientRect();
  return {
    // The stage is the box the widget row and the panels share.
    widgets: Math.round(r('.stage').right),
    hero: r('aml-dashboard .hero'),
    rail: r('aml-dashboard .grid__side'),
    main: r('aml-dashboard .grid__main'),
  };
});
check('the dashboard runs to the page\'s right edge, where the widget row ends', Math.abs(edges.hero.right - edges.widgets) <= 1, edges);
check('the risk card spans the main column and the rail',
  Math.abs(edges.hero.left - edges.main.left) <= 1 && Math.abs(edges.hero.right - edges.rail.right) <= 1, edges);

console.log('\nEDD checkpoints');
check('the card keeps its three columns and gains Actions on crossing',
  (await page.locator('aml-dashboard .card').filter({ hasText: 'Next EDD checkpoints' }).locator('thead th').allInnerTexts()).slice(0, 4).join('|') ===
    'Checkpoint|Next threshold|Player position|Actions on crossing');
check('both checkpoints say Global and carry a working edit button',
  (await page.getByRole('button', { name: 'Edit: Lifetime deposits checkpoint' }).getAttribute('aria-disabled')) === null &&
  (await page.getByRole('button', { name: 'Edit: Lifetime net loss checkpoint' }).count()) === 1 &&
  (await page.locator('aml-dashboard .tbl--edd .src ui-pill').allInnerTexts()).join('|') === 'Global|Global');
check('each row leads with what it measures',
  (await page.locator('aml-dashboard .tbl--edd tbody th').allInnerTexts()).map((t) => t.split('\n')[0].trim()).join('|') === 'Lifetime deposits|Lifetime net loss');

console.log('\nPill');
const pills = await page.evaluate(() => {
  const read = (el) => { const c = getComputedStyle(el); return [c.height, c.paddingLeft, c.fontSize, c.lineHeight, c.fontWeight, c.borderRadius, c.backgroundColor, c.color].join(' '); };
  const probe = document.createElement('ui-pill');
  const band = document.querySelector('aml-dashboard .risk__band');
  // A real EDD pill at the default size, built the way the app builds one.
  for (const a of band.attributes) if (a.name.startsWith('_ngcontent') || a.name.startsWith('_nghost')) probe.setAttribute(a.name, '');
  probe.setAttribute('data-sev', 'EDD');
  probe.setAttribute('data-size', 'md');
  band.after(probe);
  const out = { band: read(band), edd: read(probe) };
  probe.remove();
  return out;
});
check('the High risk pill is the EDD pill: same size, type, ground and ink', pills.band === pills.edd, pills);

console.log('\nScore-card');
check('23 parameters in 6 sections',
  (await page.locator('aml-dashboard .tbl--score tbody tr:not(.band)').count()) === 23 &&
  (await page.locator('aml-dashboard .tbl--score tr.band').count()) === 6);
check('every parameter has an info button with a name',
  (await page.locator('aml-dashboard .tbl--score button.info[aria-label^="About "]').count()) === 23);
check('a zero says what it is a zero of', (await row('Domestic PEP').locator('.num').innerText()).replace(/\s+/g, '') === '0of75');
check('a met field shows its points and nothing else', (await row('PAR link').locator('.num').innerText()).trim() === '25');
const seeded = await row('Occupation associated with risk').innerText();
check('an overridden field says so, to what, for how long, by whom',
  /Overridden to 50 points until revoked by Amara Okafor\. System result: not met\./.test(seeded) &&
  (await row('Occupation associated with risk').locator('.src ui-pill').innerText()) === 'Override' &&
  (await row('Occupation associated with risk').getByRole('button', { name: 'Edit override: Occupation associated with risk' }).count()) === 1, seeded);
check('the Risk column says High risk or Low risk on every row, nothing else',
  (await page.locator('aml-dashboard .tbl--score .risk-cell').allInnerTexts()).every((t) => /^(High risk|Low risk)$/.test(t.trim())) &&
  (await row('PAR link').locator('.risk-cell').innerText()).trim() === 'High risk' && (await row('Domestic PEP').locator('.risk-cell').innerText()).trim() === 'Low risk' &&
  (await page.locator('aml-dashboard .tbl--score thead th').nth(2).innerText()) === 'Risk');
check('a High risk pill in the score-card wears the EDD pill\'s ink, like the one in the risk card',
  await page.evaluate(() => { const ink = (el) => getComputedStyle(el).color; const cell = [...document.querySelectorAll('aml-dashboard .tbl--score .risk-cell ui-pill')].find((e) => e.textContent.trim() === 'High risk');
    // A real EDD pill, built the way the app builds one, so the check does not depend on the widget being on the page.
    const edd = document.createElement('ui-pill'); for (const a of cell.attributes) if (a.name.startsWith('_ngcontent') || a.name.startsWith('_nghost')) edd.setAttribute(a.name, ''); edd.setAttribute('data-sev', 'EDD'); cell.after(edd);
    const out = ink(cell) === ink(edd) && ink(cell) === ink(document.querySelector('aml-dashboard .risk__band')) && ink(cell) === 'rgb(127, 29, 29)'; edd.remove(); return out; }));
check('every row says Auto or Override, with a pencil beside it',
  (await page.locator('aml-dashboard .tbl--score tbody .src ui-pill').allInnerTexts()).filter((t) => t === 'Auto').length === 22 &&
  (await page.locator('aml-dashboard .tbl--score tbody .src .icon-btn').count()) === 23);
check('the total is stated in the risk card and the table foot, not a third time in the card head',
  (await page.locator('aml-dashboard .card__aside').count()) === 0);
check('the last column is named', (await page.locator('aml-dashboard .tbl--score thead th').last().innerText()) === 'Source');
check('the total row sits on the same hairline as the rows above it', await page.evaluate(() => {
  const c = (sel) => getComputedStyle(document.querySelector(sel)).borderTopColor;
  return c('aml-dashboard .tbl--score tfoot th') === c('#score-domestic-pep > th');
}));
check('the foot total matches the head', (await text('aml-dashboard tfoot .sum')) === '175');
const sums = (await page.locator('aml-dashboard tr.band .num').allInnerTexts()).map(Number);
check('section subtotals add up to it', sums.reduce((a, b) => a + b, 0) === 175, sums);

console.log('\nOverride');
await row('Domestic PEP').getByRole('button', { name: /Override/ }).click();
await page.waitForTimeout(300);
check('Override opens the dialog', (await dialog.count()) === 1);
check('it opens on the opposite of the current result', await dialog.getByRole('radio', { name: '75 points' }).isChecked());
check('and on a number of days', await dialog.getByRole('radio', { name: 'For a number of days' }).isChecked());
const save = dialog.getByRole('button', { name: 'Save override' });
check('nothing in the dialog opens with a focus mark on it',
  await page.evaluate(() => !document.activeElement?.matches('input, textarea, button')));
const effect = async () => (await dialog.locator('.effect__row').allInnerTexts()).map((t) => t.replace(/arrow_forward/g, '>').replace(/\s+/g, ' ').trim()).join(' | ');
check('the dialog shows the change as before and after, for the field and the player',
  (await effect()) === 'This field 0 > changes to 75 points | Player total 175 > changes to 250 points | Risk rating High risk > changes to Critical', await effect());
await dialog.getByRole('radio', { name: '0 points' }).check();
check('and keeps the arrow, adding "(unchanged)", when the answer is what the field already scores',
  (await effect()) === 'This field 0 > stays 0 points (unchanged) | Player total 175 > stays 175 points (unchanged) | Risk rating High risk > stays High risk (unchanged)', await effect());
const hSame = await dialog.locator('.panel').evaluate((e) => e.getBoundingClientRect().height);
await dialog.getByRole('radio', { name: '75 points' }).check();
const hChanged = await dialog.locator('.panel').evaluate((e) => e.getBoundingClientRect().height);
check('the summary holds its height as the answer changes', hSame === hChanged, [hSame, hChanged]);
const h1 = await dialog.locator('.panel').evaluate((e) => e.getBoundingClientRect().height);
{
  // "For N days" names the date it works out to; the other answer has none.
  const ends = async () => (await dialog.locator('.days__ends').count()) ? (await dialog.locator('.days__ends').innerText()).trim() : '';
  const days = +(await dialog.locator('.days__input').inputValue());
  const due = new Date(); due.setDate(due.getDate() + days);
  const want = 'Ends ' + new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(due);
  check('"For N days" shows the date it ends, on the right', (await ends()) === want &&
    await dialog.evaluate((el) => el.querySelector('.days__ends').getBoundingClientRect().left > el.querySelector('.days__unit').getBoundingClientRect().right), [await ends(), want]);
}
await dialog.getByRole('radio', { name: 'Until the override is revoked' }).check();
const h2 = await dialog.locator('.panel').evaluate((e) => e.getBoundingClientRect().height);
check('choosing the other duration does not change the dialog\'s height', h1 === h2, [h1, h2]);
// Tabbing through the form must not change the answer. The field used to
// choose "For N days" on focus, so Points > Reason by keyboard overwrote
// "Until revoked" on the way past.
await dialog.getByRole('radio', { name: '75 points' }).focus();
const stops = [];
for (let i = 0; i < 2; i++) {
  await page.keyboard.press('Tab');
  stops.push(await page.evaluate(() => document.activeElement.tagName + (document.activeElement.classList.contains('days__input') ? '.days' : '')));
}
check('with "Until revoked" chosen, Tab goes radio > Reason and skips the idle days field',
  stops.join(' ') === 'INPUT TEXTAREA' && await dialog.getByRole('radio', { name: 'Until the override is revoked' }).isChecked(), stops);
await dialog.locator('.days__input').click();
check('pressing into the days field chooses days', await dialog.getByRole('radio', { name: 'For a number of days' }).isChecked());
check('Save waits for a reason', await save.isDisabled());
await dialog.locator('textarea').fill('Customer disclosed a council seat on a call.');
check('then is available', await save.isEnabled());
await dialog.locator('.days__input').fill('');
check('an empty field mid-edit blocks Save but is not yet called an error',
  (await save.isDisabled()) && (await dialog.locator('.days__error').count()) === 0);
await dialog.locator('.days__input').fill('0');
await dialog.locator('textarea').focus();
check('zero days is refused, with a message once the field is left', (await save.isDisabled()) && (await dialog.locator('.days__error').count()) === 1);
await dialog.locator('.days__input').fill('14');
// The stepper arrows fire a native change, which used to bubble into the
// radio group and unset it - taking the field away mid-click.
await dialog.locator('.days__input').focus();
await page.keyboard.press('ArrowUp');
await dialog.locator('.days__input').dispatchEvent('change');
await page.waitForTimeout(100);
check('stepping the days keeps the field and its radio',
  (await dialog.locator('.days__input').count()) === 1 &&
  (await dialog.locator('.days__input').inputValue()) === '15' &&
  (await dialog.getByRole('radio', { name: 'For a number of days' }).isChecked()));
await dialog.locator('.days__input').fill('14');
await shot('dash-override-dialog');
await save.click();
await page.waitForTimeout(400);
check('saving closes the dialog', (await dialog.count()) === 0);
check('the total moves to 250, which is Critical', (await total()) === 250 && (await text('aml-dashboard tfoot .sum')) === '250' && (await text('aml-dashboard .risk__band')) === 'Critical');
check('at 250 the Critical cap is full, and the marker is on the end of the bar', await page.evaluate(() => {
  const seg = document.querySelector('aml-dashboard .scale__seg[data-band="critical"]').getBoundingClientRect();
  const fill = document.querySelector('aml-dashboard .scale__seg[data-band="critical"] .scale__fill').getBoundingClientRect();
  return Math.abs(fill.width - seg.width) <= 1;
}));
const pep = await row('Domestic PEP').innerText();
check('the row shows the override and its end date', /Overridden to 75 points until \d{2} \w{3} \d{4} by Liz Fernandez/.test(pep), pep);
{
  const events = (await page.locator('aml-dashboard .events__item').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  check('the override is logged with its reason',
    events.some((t) => /^Domestic PEP overridden to 75 points, for 14 days: total 250 Reason: \S/.test(t)), events.slice(0, 3));
  check('the rating change is logged as the system\'s, and lands on the open case as a trigger',
    (await page.locator('aml-dashboard .events__what').allInnerTexts()).slice(0, 2).join(' | ') ===
      'Trigger added to AML case #AML-1042: Risk rating: High risk to Critical | Risk rating changed from High risk to Critical');
}
check('nothing is promised above Critical', (await page.locator('aml-dashboard .risk__next').count()) === 0);

await row('Sanctioned individual').getByRole('button', { name: /Override/ }).click();
await dialog.locator('textarea').fill('Confirmed match after manual review.');
await dialog.getByRole('radio', { name: 'Until the override is revoked' }).check();
await dialog.getByRole('button', { name: 'Save override' }).click();
await page.waitForTimeout(400);
check('Critical has no ceiling: another 500 points is still Critical, and logs no second rating change',
  (await total()) === 750 && (await text('aml-dashboard .risk__band')) === 'Critical' &&
  (await page.locator('aml-dashboard .events__what').allInnerTexts()).filter((t) => /^Risk rating changed from High risk to Critical/.test(t)).length === 1);

await row('Sanctioned individual').getByRole('button', { name: /Edit override/ }).click();
await dialog.getByRole('button', { name: 'Revoke override' }).click();
await page.waitForTimeout(300);
const revokeBtn = dialog.getByRole('button', { name: 'Revoke override' });
check('Revoke asks for a reason before it does anything',
  (await total()) === 750 && (await text('score-override-dialog .panel__title')) === 'Revoke override' &&
  (await revokeBtn.isDisabled()) && await page.evaluate(() => document.activeElement?.classList.contains('revoke-reason')));
check('and shows what revoking will do, before and after',
  (await effect()) === 'This field 500 > changes to 0 points | Player total 750 > changes to 250 points | Risk rating Critical > stays Critical (unchanged)', await effect());
await dialog.locator('.revoke-reason').fill('Match ruled out by the second review.');
await revokeBtn.click();
await page.waitForTimeout(400);
check('revoking hands the field back to the system', (await total()) === 250 && /Low risk/.test(await row('Sanctioned individual').innerText()) &&
  (await row('Sanctioned individual').locator('.src ui-pill').innerText()) === 'Auto');
const toast = page.locator('dashboard-toast .toast');
check('and says so, in a live region; the reason step replaced Undo',
  (await toast.locator('.toast__text').innerText()) === 'Override revoked. Sanctioned individual now scores 0 points.' &&
  (await page.locator('dashboard-toast [role="status"]').count()) === 1 &&
  (await toast.getByRole('button', { name: 'Undo' }).count()) === 0);
const revoked = (await page.locator('aml-dashboard .events__item').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).find((t) => /override revoked/.test(t)) ?? '';
check('the revoke is in the audit log with its reason', /Sanctioned individual override revoked: total 250 Reason: Match ruled out by the second review\./.test(revoked), revoked);
await toast.getByRole('button', { name: 'Dismiss' }).click();
check('Dismiss starts it leaving, out of reach of the pointer', await toast.evaluate((el) => el.classList.contains('toast--leaving') && getComputedStyle(el).pointerEvents === 'none').catch(() => false));
// The exit is 150ms; the toast is in the DOM until it has finished.
await page.waitForTimeout(300);
check('Dismiss removes it', (await toast.count()) === 0);
// A second toast, to watch it wait and leave: pin the field at what it scores.
await row('Sanctioned individual').getByRole('button', { name: /Override/ }).click();
await dialog.getByRole('radio', { name: '0 points', exact: true }).check();
await dialog.locator('textarea').fill('Pinned at zero while the review is open.');
await dialog.getByRole('button', { name: 'Save override' }).click();
await page.waitForTimeout(300);
await toast.hover();
await page.waitForTimeout(6500);
check('the toast waits while the pointer is on it', (await toast.count()) === 1);
await page.mouse.move(700, 300);
await page.waitForTimeout(6500);
check('and goes on its own once left alone', (await toast.count()) === 0);

await row('PAR link').getByRole('button', { name: /Override/ }).click();
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
check('Escape closes the dialog and changes nothing', (await dialog.count()) === 0 && (await total()) === 250 && (await dash.isVisible()));

console.log('\nCheckpoint override');
{
  const cp = page.locator('checkpoint-dialog');
  const cpRow = page.locator('#score-checkpoint-lifetime-deposits');
  await page.getByRole('button', { name: 'Edit: Lifetime deposits checkpoint' }).click();
  await page.waitForTimeout(300);
  check('the pencil opens the checkpoint dialog, which says it is for this player only',
    (await cp.count()) === 1 && /applies to this player only/.test(await cp.innerText()) &&
    (await cp.locator('.money__input').inputValue()) === '25000' && await cp.getByRole('button', { name: 'Save override' }).isDisabled());
  await cp.locator('.money__input').fill('40000');
  check('it shows the threshold before and after, and where the player stands against it',
    /£25,000\s*arrow_forward\s*changes to\s*£40,000/.test(await cp.locator('.effect').innerText()) && /£18,460\s*is 46% of the way/.test(await cp.locator('.effect').innerText()), await cp.locator('.effect').innerText());
  await cp.getByRole('radio', { name: 'Open an EDD case', exact: true }).check();
  await cp.locator('textarea').fill('Source of funds verified to £40,000.');
  await cp.getByRole('button', { name: 'Save override' }).click();
  await page.waitForTimeout(400);
  const txt = (await cpRow.innerText()).replace(/\s+/g, ' ');
  check('the row shows the player\'s own setting, marked Override, with who, when, the global value and why',
    (await cp.count()) === 0 && /£40,000 lifetime deposits/.test(txt) && /Player is at £18,460 \(46%\)/.test(txt) && /Open an EDD case Override/.test(txt) &&
    /Overridden for this player by Liz Fernandez on \d{2} \w{3} \d{4}\. Global setting: £25,000 lifetime deposits\. Source of funds verified to £40,000\./.test(txt), txt);
  check('an overridden checkpoint and an overridden field say so the same way',
    await page.evaluate(() => { const a = document.querySelector('#score-checkpoint-lifetime-deposits'); const b = document.querySelector('#score-occupation'); const s = (el) => { const c = getComputedStyle(el); return [c.fontSize, c.lineHeight, c.color, c.fontWeight].join(); };
      return s(a.querySelector('.param__override')) === s(b.querySelector('.param__override')) && a.querySelector('.src ui-pill').textContent.trim() === b.querySelector('.src ui-pill').textContent.trim() && getComputedStyle(a.querySelector('.src ui-pill')).backgroundColor === getComputedStyle(b.querySelector('.src ui-pill')).backgroundColor; }));
  const logged = (await page.locator('aml-dashboard .events__item').first().innerText()).replace(/\s+/g, ' ');
  check('the edit is in the audit log with its reason', /^Lifetime deposits checkpoint overridden for this player: £40,000, Open an EDD case Reason: Source of funds verified to £40,000\./.test(logged), logged);
  await page.getByRole('button', { name: 'Edit override: Lifetime deposits checkpoint' }).click();
  await cp.getByRole('button', { name: 'Reset to global' }).click();
  await page.waitForTimeout(250);
  check('Reset to global asks for a reason first', await cp.getByRole('button', { name: 'Reset to global' }).isDisabled());
  await cp.locator('.reset-reason').fill('Verification has lapsed.');
  await cp.getByRole('button', { name: 'Reset to global' }).click();
  await page.waitForTimeout(400);
  const after = (await cpRow.innerText()).replace(/\s+/g, ' ');
  check('and puts the global setting back', /£25,000 lifetime deposits/.test(after) && (await cpRow.locator('.src ui-pill').innerText()) === 'Global' && !/Overridden/.test(after), after);
  check('the reset is logged with its reason', /checkpoint reset to the global setting Reason: Verification has lapsed\./.test((await page.locator('aml-dashboard .events__item').first().innerText()).replace(/\s+/g, ' ')));
  await page.locator('dashboard-toast').getByRole('button', { name: 'Dismiss' }).click().catch(() => {});
  await page.waitForTimeout(300);
}

console.log('\nTables');
const lines = async () => page.evaluate(() => {
  const t = document.querySelector('aml-dashboard .mat-mdc-tab-body-active .card--tab table');
  const first = t.querySelector('thead th'); const last = t.querySelector('tbody tr:last-child td');
  return { top: getComputedStyle(first).borderTopWidth, bottom: getComputedStyle(last).borderBottomWidth, layout: getComputedStyle(t).tableLayout };
});
console.log('\nTabs');
await page.getByRole('tab', { name: /Case archive/ }).click();
await page.waitForTimeout(200);
check('opening a closed case is marked as not built',
  (await page.getByRole('button', { name: 'Open closed case #AML-0877' }).getAttribute('aria-disabled')) === 'true');
check('the archive lists closed cases with the four columns',
  (await page.locator('aml-dashboard .mat-mdc-tab-body-active thead th').allInnerTexts()).slice(0, 4).join('|') === 'Date opened|Opening trigger|Date closed|Severity' &&
  (await page.locator('aml-dashboard .mat-mdc-tab-body-active tbody tr').count()) === 3);
check('the archive table draws no line against its card, top or bottom', JSON.stringify(await lines()) === '{"top":"0px","bottom":"0px","layout":"fixed"}', await lines());
check('the risk stays on screen above the tabs', await page.locator('aml-dashboard .risk__score').isVisible());
await shot('dash-archive');
await page.getByRole('tab', { name: 'Overview' }).click();
await page.getByRole('button', { name: 'View the full audit log' }).click();
await page.waitForTimeout(200);
check('the snippet leads to the full log', (await page.getByRole('tab', { name: 'Audit log' }).getAttribute('aria-selected')) === 'true');
check('and takes focus to that tab, not back to the top of the page',
  await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab' && document.activeElement.textContent.includes('Audit log')));
check('which is what, when, who - ten at a time',
  (await page.locator('aml-dashboard .mat-mdc-tab-body-active thead th').allInnerTexts()).join('|') === 'When|What|Who' &&
  (await page.locator('aml-dashboard .mat-mdc-tab-body-active tbody tr').count()) === 10 &&
  /^Showing 10 of \d+ Show \d+ more$/.test((await text('aml-dashboard .more')).replace(/\s+/g, ' ').trim()));
// However many events the run above made: page through to the end.
const logTotal = +/of (\d+)/.exec(await text('aml-dashboard .more'))[1];
check('the button says how many the next press brings: ten, or what is left',
  (await page.locator('aml-dashboard .more button').innerText()).trim() === `Show ${Math.min(10, logTotal - 10)} more`, logTotal);
check('an override in the full log carries its reason on a second line',
  (await page.locator('aml-dashboard .tbl--audit .audit__why').count()) >= 1 && /^Reason: \S/.test((await page.locator('aml-dashboard .tbl--audit .audit__why').first().innerText()).replace(/\s+/g, ' ')));
while (await page.locator('aml-dashboard .more button').count()) {
  await page.locator('aml-dashboard .more button').click();
  await page.waitForTimeout(150);
}
check('Show more brings the rest, and then steps aside',
  (await page.locator('aml-dashboard .mat-mdc-tab-body-active tbody tr').count()) === logTotal &&
  (await page.locator('aml-dashboard .more button').count()) === 0);
check('the reason is printed without a "Reason" prefix, which only a screen reader gets',
  await page.locator('aml-dashboard .tbl--audit .audit__why').first().evaluate((el) => {
    const pre = el.querySelector('.sr-only').getBoundingClientRect();
    return el.querySelector('.sr-only').textContent === 'Reason: ' && pre.width <= 1 && pre.height <= 1;
  }));
{
  const body = page.locator('aml-dashboard .mat-mdc-tab-body-active');
  const whens = async () => (await body.locator('tbody td.when').allInnerTexts()).map((t) => Date.parse(t.replace(',', '')));
  const sorted = (list, dir) => list.every((t, i) => i === 0 || (dir === 'desc' ? list[i - 1] >= t : list[i - 1] <= t));
  const sortTh = body.locator('thead th').first();
  check('the log is newest first by default, and says so', (await sortTh.getAttribute('aria-sort')) === 'descending' && sorted(await whens(), 'desc'));
  await sortTh.getByRole('button', { name: 'When' }).click();
  await page.waitForTimeout(150);
  check('pressing When turns it oldest first, back at the first ten',
    (await sortTh.getAttribute('aria-sort')) === 'ascending' && sorted(await whens(), 'asc') && (await body.locator('tbody tr').count()) === 10, await whens());
  await sortTh.getByRole('button', { name: 'When' }).click();
  await page.waitForTimeout(150);
  const rows = async () => (await body.locator('tbody tr').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const search = async (q, from = '', to = '') => {
    await body.getByLabel('Keyword').fill(q);
    await body.getByLabel('From date').fill(from);
    await body.getByLabel('To date').fill(to);
    await body.getByRole('button', { name: 'Search' }).click();
    await page.waitForTimeout(150);
  };
  await body.getByLabel('Keyword').fill('DOMESTIC pep');
  check('typing alone does not filter: Search does', (await body.locator('tbody tr').count()) === 10);
  await body.getByLabel('Keyword').press('Enter');
  await page.waitForTimeout(150);
  check('a keyword matches the event text, whatever its case',
    (await rows()).length >= 1 && (await rows()).every((t) => /domestic pep/i.test(t)) &&
    new RegExp(`matching “DOMESTIC pep”\\. ${logTotal} in the log\\.`).test(await text('aml-dashboard .more')), await text('aml-dashboard .more'));
  await search('SECOND REVIEW');
  check('and the reason', (await rows()).length >= 1 && (await rows()).every((t) => /second review/i.test(t)), await rows());
  await search('liz fern');
  check('and the name', (await rows()).length >= 1 && (await rows()).every((t) => /Liz Fernandez/.test(t)));
  await search('', '18/11/2026', '18 Nov 2026');
  check('a date range keeps whole days, both ends included, and the count says which',
    (await rows()).length >= 1 && (await rows()).every((t) => /^18 Nov 2026/.test(t)) && /matching on 18 Nov 2026\./.test(await text('aml-dashboard .more')), await rows());
  await body.getByLabel('From date').fill('04/12/2026');
  await body.getByLabel('To date').fill('');
  await body.getByLabel('Keyword').focus();
  check('a typed date is read day first, and rewritten the way the table writes dates',
    (await body.getByLabel('From date').inputValue()) === '04 Dec 2026', await body.getByLabel('From date').inputValue());
  await body.getByLabel('From date').fill('31/02/2026');
  await body.getByRole('button', { name: 'Search' }).click();
  await page.waitForTimeout(150);
  check('a date that does not exist is refused with a message, and nothing is searched',
    (await body.locator('.filters__error').count()) === 1 && /matching on 18 Nov 2026\./.test(await text('aml-dashboard .more')));
  await body.getByRole('button', { name: 'Open the calendar' }).click();
  await page.waitForTimeout(400);
  check('the calendar is Material\'s, starts the week on Monday and closes on Escape',
    (await page.locator('mat-datepicker-content .mat-calendar').count()) === 1 &&
    (await page.locator('mat-datepicker-content .mat-calendar-table-header th').first().innerText()).trim().startsWith('M'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('and it has gone', (await page.locator('mat-datepicker-content').count()) === 0);
  await search('no such thing anywhere');
  check('nothing matching says so, and Clear brings the log back',
    /No events match/.test(await text('aml-dashboard .mat-mdc-tab-body-active tbody')) && /^Showing 0 of 0/.test(await text('aml-dashboard .more')));
  await body.getByRole('button', { name: 'Clear filters' }).click();
  await page.waitForTimeout(150);
  check('the keyword field has no clear button of its own: Clear filters is the one way',
    (await body.getByLabel('Keyword').getAttribute('type')) === 'text' && (await body.getByLabel('Keyword').getAttribute('enterkeyhint')) === 'search');
  check('Clear empties the fields and goes back to ten',
    (await body.getByLabel('Keyword').inputValue()) === '' && (await body.locator('tbody tr').count()) === 10 &&
    (await body.getByRole('button', { name: 'Clear filters' }).count()) === 0);
}
check('nor does the audit log', JSON.stringify(await lines()) === '{"top":"0px","bottom":"0px","layout":"fixed"}', await lines());
await shot('dash-audit');

console.log('\nWith the case panel');
await page.getByRole('tab', { name: 'Overview' }).click();
await page.locator('aml-dashboard .case__link').click();
await page.waitForTimeout(600);
check('the case link brings the panel up', (await panel.count()) === 1);
check('and the dashboard under it is hidden and inert',
  (await dash.getAttribute('inert')) !== null && !(await dash.isVisible()));
await page.keyboard.press('Escape');
await page.waitForTimeout(600);
check('closing the panel gives the dashboard back', (await dash.isVisible()) && (await dash.getAttribute('inert')) === null);

console.log('\nNo active case');
await page.goto(`${BASE}/?state=07&section=aml-risks`, { waitUntil: 'networkidle' });
await page.waitForTimeout(400);
await page.keyboard.press('Escape');
await page.waitForTimeout(600);
const create = page.getByRole('button', { name: 'Create AML case' });
check('with the case resolved, the card says so and offers Create beside it',
  /No active AML case/.test(await text('aml-dashboard .case')) && (await create.count()) === 1);
await create.click();
await page.waitForTimeout(300);
const makeDialog = page.locator('create-case-dialog');
const make = makeDialog.getByRole('button', { name: 'Create case' });
check('Create opens a dialog that waits for a severity and a reason', (await makeDialog.count()) === 1 && (await make.isDisabled()));
await makeDialog.getByRole('radio', { name: 'EDD' }).check();
await makeDialog.locator('textarea').fill('Customer mentioned a cash business on a call.');
await make.click();
await page.waitForTimeout(400);
check('creating closes the dialog, names the new case, and withdraws Create',
  (await makeDialog.count()) === 0 && /Active case #AML-1043 · EDD · opened/.test((await text('aml-dashboard .case')).replace(/\s+/g, ' ')) && (await create.count()) === 0);
check('and it is the newest audit event', /^AML case #AML-1043 created by an agent \(EDD severity\)/.test(await text('aml-dashboard .events__what')));

console.log('\nDev states');
const open = async (id) => {
  await page.goto(`${BASE}/?section=aml-risks&rstate=${id}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
};
const facts = async () => ({
  total: await total(),
  band: await text('aml-dashboard .risk__band'),
  caseLine: (await text('aml-dashboard .case')).replace(/\s+/g, ' ').trim(),
  widget: await page.locator('back-office-widgets article.w').count(),
  panel: await panel.count(),
  // Sections that add points, and all six rows as they read.
  drivers: await page.locator('aml-dashboard .secs__btn:not(.is-zero)').count(),
  more: (await page.locator('aml-dashboard .secs li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).join('|'),
});
await page.goto(`${BASE}/?section=aml-risks`, { waitUntil: 'networkidle' });
await page.waitForTimeout(500);
check('with no state asked for, the dashboard opens on R-03 with the case panel closed',
  new URL(page.url()).searchParams.get('rstate') === 'R-03' && (await panel.count()) === 0 && (await dash.isVisible()) && (await total()) === 175);
check('the switcher offers the dashboard\'s own states, not the modal\'s',
  (await page.locator('dev-state-switcher option').allInnerTexts()).map((t) => t.trim().slice(0, 4)).join(',') === 'R-01,R-02,R-03,R-04,R-05,R-06,R-07,R-08' &&
  (await text('dev-state-switcher .dev__label')) === 'Risk state');

await open('R-01');
let f = await facts();
check('R-01: 35 points, Low risk, no case, no AML widget, Create offered',
  f.total === 35 && f.band === 'Low risk' && f.widget === 0 && /^No active AML case Create AML case$/.test(f.caseLine), f);
check('R-01: the checkpoint is the low risk one, as production draws it',
  /Global low risk checkpoint/.test(await text('aml-dashboard .tbl--edd tbody')) && /£37,500 lifetime deposits/.test(await text('aml-dashboard .tbl--edd tbody')));

await open('R-02');
f = await facts();
check('R-02: 90 points, Medium risk, an AML case open, 10 points to High',
  f.total === 90 && f.band === 'Medium risk' && /^Active case #AML-1042 · AML/.test(f.caseLine) && f.widget === 1 &&
  (await text('aml-dashboard .risk__next')) === '10 points to High risk', f);
await row('Roulette').getByRole('button', { name: /Override/ }).click();
check('R-02: the dialog shows the rating about to change',
  (await dialog.locator('.effect__row').last().innerText()).replace(/arrow_forward/g, '>').replace(/\s+/g, ' ').trim() === 'Risk rating Medium risk > changes to High risk');
await dialog.locator('textarea').fill('Played roulette on a second device.');
await dialog.getByRole('button', { name: 'Save override' }).click();
await page.waitForTimeout(400);
check('R-02: one 10-point override crosses into High', (await total()) === 100 && (await text('aml-dashboard .risk__band')) === 'High risk');
check('R-02: with a case already open the rise adds a trigger to it, and no second case',
  (await text('dashboard-toast .toast__text')) === 'Override saved. Roulette now scores 10 points. A trigger was added to the open case.' &&
  (await page.locator('back-office-widgets article.w').count()) === 1 &&
  (await page.locator('aml-dashboard .events__what').allInnerTexts()).slice(0, 2).join(' | ') ===
    'Trigger added to AML case #AML-1042: Risk rating: Medium risk to High risk | Risk rating changed from Medium risk to High risk');
await page.locator('aml-dashboard .case__link').click();
await page.waitForTimeout(700);
check('R-02: and the case itself shows the trigger, the way any trigger arrives',
  /Risk rating: Medium risk to High risk/.test(await panel.innerText()), (await panel.innerText()).slice(0, 300));
await page.keyboard.press('Escape');
await page.waitForTimeout(500);

await open('R-01');
await row('Sanctioned individual').getByRole('button', { name: /Override/ }).click();
await dialog.locator('textarea').fill('Confirmed match after manual review.');
await dialog.getByRole('button', { name: 'Save override' }).click();
await page.waitForTimeout(500);
check('R-01: an override that raises the rating with no case open creates one, as a system change would',
  (await text('aml-dashboard .risk__band')) === 'Critical' && (await page.locator('back-office-widgets article.w').count()) === 1 &&
  (await text('dashboard-toast .toast__text')) === 'Override saved. Sanctioned individual now scores 500 points. An AML case was created.');

await open('R-04');
f = await facts();
check('R-04: 1,080 points, Critical, every section scoring',
  f.total === 1080 && f.band === 'Critical' && f.drivers === 6 && /^Profile 725\|/.test(f.more) &&
  (await page.locator('aml-dashboard .risk__next').count()) === 0, f);
await page.locator('aml-dashboard .secs__btn', { hasText: 'Activity' }).click();
await page.waitForTimeout(350);
check('R-04: a section with seven fields lists all seven', (await page.locator('.pop--drivers .drivers--all li').count()) === 7);
await page.keyboard.press('Escape');
await page.waitForTimeout(250);

await open('R-05');
f = await facts();
const notes = (await page.locator('aml-dashboard .tbl--score .param__override').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
check('R-05: four overrides, up and down, timed and until revoked',
  f.total === 170 && f.band === 'High risk' && notes.length === 4 &&
  notes.filter((n) => /until revoked/.test(n)).length === 1 && notes.filter((n) => /until \d{2} \w{3} \d{4}/.test(n)).length === 3 &&
  notes.filter((n) => /Overridden to 0 points/.test(n)).length === 2, { f, notes });
check('R-05: one checkpoint is already this player\'s own, so an overridden checkpoint can be seen without making one',
  (await page.locator('aml-dashboard .tbl--edd .src ui-pill').allInnerTexts()).join('|') === 'Override|Global' &&
  /£40,000 lifetime deposits/.test(await page.locator('#score-checkpoint-lifetime-deposits').innerText()) &&
  /Overridden for this player by Priya Raman-Castellanos/.test(await page.locator('#score-checkpoint-lifetime-deposits .param__override').innerText()));
check('R-05: a met field overridden to zero still says the system has it as met',
  /System result: met\./.test(await row('Roulette').innerText()) && /0\s*of\s*10/.test(await row('Roulette').locator('.num').innerText()));
const longRow = await page.evaluate(() => {
  const r = document.getElementById('score-high-deposit'); const t = r.closest('table');
  return { rowW: r.scrollWidth, tableW: t.clientWidth, h: r.getBoundingClientRect().height };
});
check('R-05: a long reason wraps inside its column', longRow.rowW <= longRow.tableW && longRow.h > 60, longRow);
const ended = (await page.locator('aml-dashboard .param__ended').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
check('R-05: an override that ran out is still on its row, with when and what it was',
  ended.length === 1 && /^Override ended \d{2} \w{3} \d{4}\. It set this to 0 points for 7 days, by Daniel Reyes\. Back on the system result\.$/.test(ended[0]), ended);
const lapsedRow = await row('Stacking deposits').innerText();
check('R-05: and that row scores and reads as the system has it, with a fresh Override on offer',
  /High risk/.test(lapsedRow) && /Auto/.test(lapsedRow) && !/Overridden/.test(lapsedRow.split('Override ended')[0]) &&
  (await row('Stacking deposits').locator('.num').innerText()).trim() === '20' &&
  (await row('Stacking deposits').getByRole('button', { name: 'Override: Stacking deposits' }).count()) === 1, lapsedRow);
await shot('dash-r05');

await open('R-06');
f = await facts();
check('R-06: zero points, Low risk, and all six sections read 0',
  f.total === 0 && f.band === 'Low risk' && f.drivers === 0 && f.more === 'Profile 0|Payments 0|Jurisdiction 0|Affordability 0|Product risk 0|Activity / Behaviour 0' && f.widget === 0, f);
check('R-06: the latest events say what will appear there', /No AML events yet/.test(await text('aml-dashboard .grid__side')));
await page.getByRole('tab', { name: 'Case archive (0)' }).click();
await page.waitForTimeout(200);
check('R-06: so does the archive', /No closed AML cases/.test(await text('aml-dashboard .mat-mdc-tab-body-active')));
await page.getByRole('tab', { name: 'Audit log' }).click();
await page.waitForTimeout(200);
check('R-06: and the audit log', /No AML events yet/.test(await text('aml-dashboard .mat-mdc-tab-body-active')) && (await page.locator('aml-dashboard .more').count()) === 0);
await shot('dash-r06');

await open('R-07');
await page.getByRole('tab', { name: 'Case archive (12)' }).click();
await page.waitForTimeout(200);
check('R-07: twelve closed cases', (await page.locator('aml-dashboard .mat-mdc-tab-body-active tbody tr').count()) === 12);
await page.getByRole('tab', { name: 'Audit log' }).click();
await page.waitForTimeout(200);
check('R-07: sixty-four events, ten at a time', (await text('aml-dashboard .more')).replace(/\s+/g, ' ').trim() === 'Showing 10 of 64 Show 10 more');

console.log('\nSystem change and freshness');
await open('R-03');
check('the risk card says when the score last changed, with the exact time behind it',
  /^Updated \d+ (day|month)s? ago$/.test((await text('aml-dashboard .risk__updated')).replace(/\s+/g, ' ').trim()) &&
  /\d{4}-\d{2}-\d{2}T/.test((await page.locator('aml-dashboard .risk__updated time').getAttribute('datetime')) ?? '') &&
  (await page.locator('aml-dashboard .risk__updated time').getAttribute('tabindex')) === '0');
// The exact time is a tooltip that the keyboard reaches too, not a title.
// Refresh is the last stop in the header, so "Updated" is the next Tab.
await page.locator('aml-dashboard .ad__refresh').focus();
await page.keyboard.press('Tab');
await page.waitForTimeout(500);
check('focusing "Updated" shows the exact time', /\d{2} \w{3} \d{4}, \d{2}:\d{2}/.test((await page.locator('.mat-mdc-tooltip').allInnerTexts()).join(' ')));
await page.keyboard.press('Escape');
await open('R-06');
check('a player who has never scored has no "Updated" line', (await page.locator('aml-dashboard .risk__updated').count()) === 0);
const systemChange = page.getByRole('button', { name: 'System change' });
await systemChange.click();
await page.waitForTimeout(400);
check('System change meets the next field: 25 points, still Low, still no case',
  (await total()) === 25 && (await text('aml-dashboard .risk__band')) === 'Low risk' && (await page.locator('back-office-widgets article.w').count()) === 0 &&
  /High risk/.test(await row('Linked account (household link)').innerText()));
check('the card now says it was updated just now', (await text('aml-dashboard .risk__updated')).replace(/\s+/g, ' ').trim() === 'Updated just now');
check('and a notice says what the system did',
  (await text('dashboard-toast .toast__text')) === 'System update. Linked account (household link) is now met: +25 points.');
await systemChange.click();
await page.waitForTimeout(500);
check('the next one crosses into Medium and an AML case is created, with its widget',
  (await total()) === 75 && (await text('aml-dashboard .risk__band')) === 'Medium risk' &&
  (await page.locator('back-office-widgets article.w').count()) === 1 &&
  /^Active case #AML-1042 · AML/.test((await text('aml-dashboard .case')).replace(/\s+/g, ' ').trim()) &&
  /Rating is now Medium risk\. An AML case was created\.$/.test(await text('dashboard-toast .toast__text')));
check('the log has the field, the rating change and the case, newest first',
  (await page.locator('aml-dashboard .events__what').allInnerTexts()).slice(0, 3).join(' | ') ===
    'AML case #AML-1042 created (AML severity) | Risk rating changed from Low risk to Medium risk | Linked account (similar details) met: +50 points, total 75');
await systemChange.click();
await page.waitForTimeout(500);
check('a further rise does not open a second case: it adds a trigger to the open one',
  (await total()) === 150 && (await text('aml-dashboard .risk__band')) === 'High risk' &&
  (await page.locator('back-office-widgets article.w').count()) === 1 &&
  /Rating is now High risk\. A trigger was added to the open case\.$/.test(await text('dashboard-toast .toast__text')));

console.log('\nRating since, and a case in other hands');
await open('R-03');
check('the card says how long the player has held this rating',
  /^High risk since \d{2} \w{3} \d{4}$/.test(await text('aml-dashboard .risk__since')));
await open('R-06');
check('a rating that has never changed has no "since"', (await page.locator('aml-dashboard .risk__since').count()) === 0);
await page.getByRole('button', { name: 'System change' }).click();
await page.getByRole('button', { name: 'System change' }).click();
await page.waitForTimeout(400);
check('and gains one the moment the rating changes', /^Medium risk since \d{2} \w{3} \d{4}$/.test(await text('aml-dashboard .risk__since')));

await open('R-08');
const lockedLine = (await text('aml-dashboard .case')).replace(/\s+/g, ' ').trim();
check('R-08: the case line names who holds the lock', /^Active case #AML-1042 · EDD · opened \d{2} \w{3} \d{4} · locked to \S+/.test(lockedLine), lockedLine);
await open('R-03');
check('R-03: a case locked to you says nothing extra', (await page.locator('aml-dashboard .case__lock').count()) === 0);
await open('R-08');
await page.locator('aml-dashboard .case__link').click();
await page.waitForTimeout(600);
check('R-08: the case number still opens the case, and the panel says it is locked',
  (await panel.count()) === 1 && /Locked to/i.test(await panel.innerText()) && (await page.locator('confirm-unlock-dialog').count()) === 0);

console.log('\nOne card, one height');
const heights = {};
const ends = {};
for (const id of ['R-01', 'R-02', 'R-03', 'R-04', 'R-05', 'R-06', 'R-07', 'R-08']) {
  await open(id);
  const m = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel).getBoundingClientRect();
    const hero = r('aml-dashboard .hero'), marker = r('aml-dashboard .scale__marker'), fill = r('aml-dashboard .scale__seg.is-current .scale__fill');
    const foot = r('aml-dashboard .risk__foot'), why = r('aml-dashboard .why');
    return { h: hero.height, off: Math.abs(marker.left + marker.width / 2 - fill.right), edges: Math.abs(foot.bottom - why.bottom) };
  });
  heights[id] = m.h;
  ends[id] = m;
}
check('the risk card is the same height for every player, from nothing scoring to sixteen fields',
  new Set(Object.values(heights)).size === 1, heights);
check('the marker sits on the end of the fill (a radius in, at the two ends of the bar)',
  Object.values(ends).every((m) => m.off <= 9.5) && ['R-02', 'R-03', 'R-05'].every((id) => ends[id].off <= 1), ends);
check('both halves of the card end on the same line', Object.values(ends).every((m) => m.edges <= 1), ends);
await open('R-06');
// Measured from the card's own top: the AML widget arrives above it when the
// case is created, which moves the whole dashboard, not the card's height.
const below = () => page.evaluate(() => document.querySelector('aml-dashboard .grid').getBoundingClientRect().top - document.querySelector('aml-dashboard .hero').getBoundingClientRect().top);
const before = await below();
for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'System change' }).click();
await page.waitForTimeout(400);
const after = await below();
check('fields starting to score do not move anything below the card', before === after, [before, after]);

await page.locator('dev-state-switcher select').selectOption('R-04');
await page.waitForTimeout(400);
check('choosing a state in the switcher applies it and goes back to Overview',
  (await total()) === 1080 && new URL(page.url()).searchParams.get('rstate') === 'R-04' &&
  (await page.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')) === 'true');

console.log('\nNarrow');
await page.setViewportSize({ width: 360, height: 760 });
await page.goto(`${BASE}/?state=02&section=aml-risks`, { waitUntil: 'networkidle' });
await page.waitForTimeout(400);
await page.keyboard.press('Escape');
await page.waitForTimeout(600);
const narrow = await page.evaluate(() => ({
  pageW: document.documentElement.scrollWidth,
  dashW: document.querySelector('aml-dashboard').scrollWidth,
  clientW: document.querySelector('aml-dashboard').clientWidth,
}));
check('at 360 nothing scrolls sideways but the tables inside their cards',
  narrow.pageW <= 360 && narrow.dashW <= narrow.clientW, narrow);
const stacked = await page.evaluate(() => {
  const box = document.querySelector('aml-dashboard').getBoundingClientRect();
  const btn = document.querySelector('#score-domestic-pep .src .icon-btn').getBoundingClientRect();
  const card = document.querySelector('aml-dashboard .tbl--score').closest('.card__scroll');
  return { right: btn.right, edge: box.right, scrolls: card.scrollWidth > card.clientWidth + 1, opacity: getComputedStyle(document.querySelector('#score-domestic-pep .src .icon-btn')).opacity };
});
check('at 360 the score-card stacks: Override is on screen without scrolling sideways',
  stacked.right <= stacked.edge && !stacked.scrolls && stacked.opacity === '1', stacked);
await page.locator('#score-domestic-pep').scrollIntoViewIfNeeded();
await shot('dash-360');

// A summary link from another tab: the score-card is on Overview, so the link
// has to take the agent there before it can land on the row.
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${BASE}/?section=aml-risks`, { waitUntil: 'networkidle' });
for (const name of [/Case archive/, /Audit log/]) {
  await page.getByRole('tab', { name }).click();
  await page.waitForTimeout(150);
  await page.locator('aml-dashboard .secs__btn').first().click();
  await page.waitForTimeout(350);
  await page.locator('.pop--drivers .text-btn').first().click();
  await page.waitForTimeout(900);
  const landed = await page.evaluate(() => ({
    tab: document.querySelector('aml-dashboard [role=tab][aria-selected=true]')?.textContent.trim(),
    row: document.activeElement?.closest('tr')?.id ?? '',
  }));
  check(`a summary link from ${name.source} opens Overview and lands on its row`,
    landed.tab === 'Overview' && landed.row.startsWith('score-'), landed);
}

// On a wide monitor the page still runs edge to edge; the width goes to the
// parts that read well long, not to the gap between a field and its points.
await page.setViewportSize({ width: 1920, height: 1000 });
await page.goto(`${BASE}/?section=aml-risks`, { waitUntil: 'networkidle' });
const wide = await page.evaluate(() => {
  const box = (s) => document.querySelector(s).getBoundingClientRect();
  return { gap: box('.stage').right - box('aml-dashboard .hero').right, left: box('aml-dashboard .hero').left - box('.stage').left, why: box('aml-dashboard .why').width, rail: box('aml-dashboard .grid__side').width };
});
check('at 1920 the dashboard is still full width, the summary stops at 520 and the rail grows to 400',
  Math.abs(wide.gap) <= 1 && Math.abs(wide.left) <= 1 && wide.why <= 521 && Math.abs(wide.rail - 400) <= 1, wide);

// The page scrolls one way. Measured with the guard off, so a real overflow
// is caught here and not just hidden.
for (const width of [1920, 1440, 1320, 1280, 1024, 768]) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${BASE}/?section=aml-risks`, { waitUntil: 'networkidle' });
  const side = await page.evaluate(() => {
    const scroller = document.querySelector('aml-dashboard');
    scroller.style.overflowX = 'auto';
    const over = scroller.scrollWidth - scroller.clientWidth;
    scroller.style.overflowX = '';
    const cards = [...document.querySelectorAll('aml-dashboard .card__scroll')].map((c) => c.scrollWidth - c.clientWidth);
    return { over, cards: Math.max(0, ...cards) };
  });
  check(`${width}: nothing scrolls sideways, page or table`, side.over <= 0 && side.cards <= 1, side);
}

console.log(`\npage errors: ${pageErrors.length}`);
pageErrors.slice(0, 3).forEach((e) => console.log('  !', e.slice(0, 200)));
await browser.close();
console.log(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
process.exit(failed || pageErrors.length ? 1 : 0);
