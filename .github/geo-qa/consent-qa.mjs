import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.cwd();
const ID = 'G-HLHS3ME3RG';
const origin = 'https://reem.marketing';
const report = { static: {}, staging: [], production: [], actualTag: {} };
const out = path.join(root, '.geo-qa-results');
await fs.mkdir(out, { recursive: true });
const sitemap = await fs.readFile(path.join(root, 'sitemap.xml'), 'utf8');
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
assert.equal(urls.length, 72);
assert.equal(new Set(urls).size, 72);
function localPath(url) {
  let rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const result = path.resolve(root, rel);
  if (!result.startsWith(root + path.sep)) throw new Error('Invalid path');
  return result;
}
for (const url of urls) {
  const html = await fs.readFile(localPath(url), 'utf8');
  assert.equal((html.match(/src=["']\/assets\/js\/privacy\.js\?v=1["']/g) || []).length, 1, url + ' privacy script');
  assert.equal((html.match(/href=["']\/assets\/css\/privacy\.css\?v=1["']/g) || []).length, 1, url + ' privacy style');
  assert.match(html, /data-rd-privacy-open/);
  assert.match(html, /<meta name="referrer" content="strict-origin">/);
  assert.match(html, /href="\/(?:ar\/)?privacy\.html"/);
  assert(!html.includes('googletagmanager.com/gtag/js'), 'No hardcoded Google tag before consent');
}
report.static = { checkedHtml: 72, result: 'PASS' };

const browser = await chromium.launch({ headless: true });
const types = { '.html':'text/html; charset=utf-8', '.js':'application/javascript', '.css':'text/css', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.svg':'image/svg+xml', '.woff2':'font/woff2', '.woff':'font/woff', '.mp4':'video/mp4', '.webm':'video/webm', '.ico':'image/x-icon' };
const isGoogle = u => /(^|\.)(googletagmanager\.com|google-analytics\.com|analytics\.google\.com|google\.com|doubleclick\.net|googleadservices\.com)$/.test(u.hostname);
async function stageContext(viewport, realTag = false) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', deviceScaleFactor: 1 });
  const hits = [];
  const missing = [];
  const syntheticDebug = [];
  await context.route('**/*', async route => {
    const r = route.request(), u = new URL(r.url());
    if (u.origin === origin) {
      try {
        const file = localPath(u);
        const stat = await fs.stat(file);
        if (!stat.isFile()) throw Error('not a file');
        await route.fulfill({ status: 200, contentType: types[path.extname(file).toLowerCase()] || 'application/octet-stream', path: file });
      } catch {
        missing.push(u.pathname);
        await route.fulfill({ status: 404, body: 'Not found' });
      }
      return;
    }
    if (isGoogle(u)) {
      hits.push({ url: r.url(), postData: r.postData() || '', kind: r.resourceType() });
      if (u.hostname === 'www.googletagmanager.com' && u.pathname === '/gtag/js' && u.searchParams.get('id') === ID) {
        if (realTag) { await route.continue(); return; }
        await route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.__rdMockTagSeen=(window.__rdMockTagSeen||0)+1;' });
      } else if (realTag && process.env.RD_SEND_DEBUG_ONCE === 'true' && syntheticDebug.length === 0 &&
        /\/g\/collect/.test(u.pathname) && u.hostname.endsWith('.google-analytics.com') &&
        u.searchParams.get('en') === 'geo_qa_debug' && u.searchParams.get('tid') === ID &&
        u.searchParams.get('gcs') === 'G101' && u.searchParams.get('npa') === '1' &&
        [origin+'/services-geo.html',origin+'/services-geo.html?utm_source=linkedin&utm_medium=profile&utm_campaign=geo_v1'].includes(u.searchParams.get('dl')) && (!u.searchParams.get('dr') || u.searchParams.get('dr') === origin+'/') &&
        (u.searchParams.get('_dbg') === '1' || u.searchParams.get('ep.debug_mode') === 'true') &&
        !r.postData() && !r.url().includes('SYNTHETIC_NOT_PII')) {
        // Explicitly authorized one-time QA: only the named synthetic debug event.
        const record = {event:'geo_qa_debug',status:'pending'}; syntheticDebug.push(record);
        try { const response = await route.fetch({timeout:10000,maxRetries:0,maxRedirects:0});
          record.status=response.status(); await route.fulfill({response}); }
        catch(e) { record.status='error'; await route.fulfill({status:204,body:''}); }
      } else {
        // Never transmit ordinary QA pageviews or advertising data.
        await route.fulfill({ status: 204, body: '' });
      }
      return;
    }
    await route.abort();
  });
  return { context, hits, missing, syntheticDebug };
}
async function visible(page, selector) { await page.locator(selector).waitFor({ state:'visible', timeout: 15000 }); }
async function geometry(page) {
  return page.evaluate(() => {
    const r = document.querySelector('#rd-privacy-panel')?.getBoundingClientRect();
    const h = document.querySelector('h1');
    return { width: innerWidth, height: innerHeight, docWidth: document.documentElement.scrollWidth,
      panel: r && { left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height },
      h1: h?.innerText || '', h1rect: h && {top:h.getBoundingClientRect().top, bottom:h.getBoundingClientRect().bottom} };
  });
}
async function stageSample(w, h, language) {
  const { context, hits, missing } = await stageContext({ width:w, height:h });
  const page = await context.newPage();
  const initial = language === 'ar' ? '/ar/' : '/';
  const next = language === 'ar' ? '/ar/services-geo.html' : '/services-geo.html';
  const other = language === 'ar' ? '/privacy.html' : '/ar/privacy.html';
  const start = origin + initial;
  await page.goto(start, { waitUntil:'domcontentloaded' });
  assert(await page.locator('#rd-privacy-panel').isHidden(), 'No arrival banner or mandatory prompt');
  await page.waitForTimeout(250);
  assert.equal(hits.length, 0, 'No Analytics request before choice');
  assert.equal((await context.cookies()).filter(c => c.name.startsWith('_ga')).length, 0);
  const arrival = await geometry(page);
  assert(arrival.docWidth <= w+1, 'No first-visit horizontal overflow');
  assert(arrival.h1rect.top >= 0 && arrival.h1rect.bottom <= h, 'Homepage title above fold');
  await page.screenshot({ path:path.join(out,`stage-${language}-${w}-arrival.png`) });
  await page.locator('footer [data-rd-privacy-open]').click();
  await visible(page, '#rd-privacy-panel');
  await page.locator('#rd-privacy-panel').scrollIntoViewIfNeeded();
  const geom = await geometry(page);
  assert(geom.panel.left >= -1 && geom.panel.right <= w+1 && geom.panel.top >= -1 && geom.panel.bottom <= h+1, 'Consent panel within viewport');
  const sizes = await page.locator('#rd-privacy-panel button').evaluateAll(e => e.map(x=>({ width:x.getBoundingClientRect().width, height:x.getBoundingClientRect().height })));
  assert.equal(sizes.length,2);
  assert(sizes.every(x => x.height >= 43 && x.width > 70), 'Adequate choice target size');
  await page.screenshot({ path:path.join(out,`stage-${language}-${w}-before.png`) });
  await page.locator('#rd-privacy-decline').click();
  await page.locator('#rd-privacy-panel').waitFor({ state:'hidden' });
  assert.equal(await page.evaluate(()=>localStorage.getItem('rd.analytics.consent.v1')), 'decline');
  assert.equal(hits.length,0);
  await page.goto(origin + next + '?utm_source=linkedin&utm_medium=organic_social&utm_campaign=geo_v1&utm_content=w01p01&private=SYNTHETIC_NOT_PII#SYNTHETIC_NOT_PII',{waitUntil:'domcontentloaded',referer:origin+'/'});
  await page.locator('#rd-privacy-panel').waitFor({ state:'hidden' });
  await page.waitForTimeout(150);
  assert.equal(hits.length,0,'Decline persists across navigation');
  await page.locator('footer [data-rd-privacy-open]').click();
  await visible(page, '#rd-privacy-panel');
  assert(await page.locator('#rd-privacy-allow').evaluate(e => document.activeElement===e));
  await page.locator('#rd-privacy-allow').click();
  await page.waitForFunction(()=>window.__rdMockTagSeen===1);
  assert.equal(hits.length,1,'One Google tag request after affirmative opt-in');
  assert.equal(await page.evaluate(()=>localStorage.getItem('rd.analytics.consent.v1')), 'allow');
  const queue = await page.evaluate(()=>window.dataLayer.map(x=>Array.from(x)));
  const cfg = queue.find(x=>x[0]==='config');
  const evt = queue.filter(x=>x[0]==='event' && x[1]==='page_view');
  assert.deepEqual(queue.find(x=>x[0]==='consent'&&x[1]==='default')[2], {analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  assert.deepEqual(queue.find(x=>x[0]==='consent'&&x[1]==='update')[2], {analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  assert.equal(cfg[1], ID); assert.equal(cfg[2].send_page_view,true);
  assert.equal(cfg[2].allow_google_signals,false); assert.equal(cfg[2].allow_ad_personalization_signals,false);
  assert.equal(cfg[2].campaign_content,'w01p01');
  assert.equal(cfg[2].page_location,origin+next);
  assert.equal(cfg[2].page_referrer,origin+'/');
  assert.equal(evt.length,0,'No manual page_view in addition to automatic config page_view');
  assert(!JSON.stringify(queue).includes('SYNTHETIC_NOT_PII'),'No raw query/hash value passed to tag');
  await page.screenshot({path:path.join(out,`stage-${language}-${w}-accepted.png`)});
  const prevHits=hits.length;
  await page.goto(origin + other, {waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__rdMockTagSeen===1);
  assert.equal(hits.length,prevHits+1,'Persistent opt-in; one tag per page');
  assert(await page.locator('#rd-privacy-panel').isHidden());
  await context.addCookies([{name:'_ga',value:'synthetic-cookie',domain:'reem.marketing',path:'/',secure:true},{name:'_ga_HLHS3ME3RG',value:'synthetic-cookie',domain:'reem.marketing',path:'/',secure:true}]);
  await page.locator('footer [data-rd-privacy-open]').click();
  const beforeRevoke=hits.length;
  await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),page.locator('#rd-privacy-decline').click()]);
  await page.waitForTimeout(200);
  assert.equal(hits.length,beforeRevoke,'No post-withdrawal Google request');
  assert.equal((await context.cookies()).filter(c=>c.name.startsWith('_ga')).length,0,'Relevant analytics cookies removed');
  assert.equal(await page.evaluate(()=>localStorage.getItem('rd.analytics.consent.v1')), 'decline');
  await page.goto(start,{waitUntil:'domcontentloaded'});
  assert(await page.locator('#rd-privacy-panel').isHidden());
  assert.equal(hits.length,beforeRevoke);
  const res={language,width:w,height:h,consent:'PASS',arrival,geometry:geom,missingAssets:[...new Set(missing)]};
  report.staging.push(res); console.log(JSON.stringify(res));
  await context.close();
}

try {
  for (const [w,h] of [[390,844],[1440,900]]) {
    for (const lang of ['en','ar']) await stageSample(w,h,lang);
  }
  // Verify the real Google library's emitted payload without transmitting events.
  // The only allowed external network is the exact tag script after synthetic opt-in;
  // all Analytics event POSTs/beacons and all additional external requests are blocked.
  const tagContext=await stageContext({width:390,height:844},true);
  const p=await tagContext.context.newPage();
  const marker='SYNTHETIC_NOT_PII';
  await p.goto(origin+'/services-geo.html?private='+marker,{waitUntil:'domcontentloaded',referer:origin+'/about.html?private='+marker});
  assert(await p.locator('#rd-privacy-panel').isHidden());
  assert.equal(tagContext.hits.length,0);
  await p.locator('footer [data-rd-privacy-open]').click();
  await visible(p,'#rd-privacy-panel');
  await p.locator('#rd-privacy-allow').click();
  await p.waitForTimeout(500);
  assert.equal(tagContext.hits.length,0,'Unsafe referrer fails closed even after opt-in');
  assert.equal(await p.evaluate(()=>localStorage.getItem('rd.analytics.consent.v1')),'allow');
  // New safe page, affirmative choice persists; origin referrer only.
  await p.goto(origin+'/services-geo.html?utm_source=linkedin&utm_medium=profile&utm_campaign=geo_v1&private='+marker,{waitUntil:'domcontentloaded',referer:origin+'/'});
  await p.locator('#rd-privacy-panel').waitFor({state:'hidden'});
  try {
    await p.waitForResponse(r=>r.url().includes('googletagmanager.com/gtag/js')&&r.status()===200,{timeout:20000});
  } catch {
    // The script may have already returned before the waiter attached.
  }
  await p.waitForTimeout(6000);
  const collect=tagContext.hits.filter(r=>/\/g\/collect|\/collect\?/.test(r.url));
  const payloads=collect.map(r=>{const u=new URL(r.url);return {host:u.hostname,measurementId:u.searchParams.get('tid'),event:u.searchParams.get('en'),page:u.searchParams.get('dl'),referrer:u.searchParams.get('dr'),consent:u.searchParams.get('gcs'),nonPersonalized:u.searchParams.get('npa'),source:u.searchParams.get('cs'),medium:u.searchParams.get('cm'),campaign:u.searchParams.get('cn')};});
  report.actualTag={unsafeReferrerBlocked:true,tagRequested:tagContext.hits.some(r=>r.url.includes('/gtag/js')), collectedRequestsIntercepted:collect.length,payloads};
  assert(collect.length>0,'Real Google tag payload not observed; live release gate remains blocked');
  assert(collect.every(r=>!(r.url+r.postData).includes(marker)),'Raw URL or referrer query leaked into real tag payload');
  assert.equal(payloads.filter(r=>r.event==='page_view').length,1,'Exactly one real page_view');
  assert(payloads.every(r=>r.measurementId===ID && r.nonPersonalized==='1' && r.consent==='G101'),'Intended stream and denied advertising consent');
  assert(payloads.every(r=>r.page && new URL(r.page).origin===origin && new URL(r.page).pathname==='/services-geo.html'),'Correct canonical page path');
  assert(payloads.every(r=>{const u=new URL(r.page);return [...u.searchParams].every(([k,v])=>({utm_source:'linkedin',utm_medium:'profile',utm_campaign:'geo_v1'}[k]===v));}),'Only allowlisted campaign values in URL');
  assert(payloads.every(r=>!r.referrer || r.referrer===origin+'/'),'Only origin-level referrer');
  assert(!tagContext.hits.some(r=>/doubleclick\.net|googleadservices\.com/.test(r.url)),'No advertising endpoints');
  console.log('ACTUAL TAG (intercepted, not sent)',JSON.stringify(report.actualTag));
  if (process.env.RD_SEND_DEBUG_ONCE === 'true') {
    // Existing verified real tag and safe, origin-only referrer; no extra navigation.
    const initialCount=tagContext.hits.length;
    await p.evaluate(id=>window.gtag('event','geo_qa_debug',{debug_mode:true,send_to:id,page_location:location.origin+'/services-geo.html',page_referrer:location.origin+'/'}),ID);
    await p.waitForTimeout(7000);
    const candidates=tagContext.hits.slice(initialCount).map(r=>{const u=new URL(r.url);return {
      host:u.hostname,path:u.pathname,event:u.searchParams.get('en'),debug:u.searchParams.get('_dbg'),debugParam:u.searchParams.get('ep.debug_mode'),
      page:u.searchParams.get('dl'),ref:u.searchParams.get('dr'),consent:u.searchParams.get('gcs'),npa:u.searchParams.get('npa'),bodyLength:r.postData.length};});
    console.log('QA DEBUG CANDIDATES',JSON.stringify(candidates));
    report.debugTransport=tagContext.syntheticDebug;
    console.log('ONE TIME QA DEBUG TRANSPORT',JSON.stringify(report.debugTransport));
  }
  await tagContext.context.close();
} catch (e) {
  report.stagingError=String(e.stack||e);
  console.error(report.stagingError);
  process.exitCode=1;
}

// Separate live-production visual QA. No interaction with third-party identity or consent.
for (const [w,h] of [[390,844],[1440,900]]) {
  for (const route of ['/','/ar/','/services-geo.html','/ar/services-geo.html']) {
    const ctx=await browser.newContext({viewport:{width:w,height:h},reducedMotion:'reduce'});
    const page=await ctx.newPage();
    const result={url:origin+route,width:w,height:h};
    try {
      const res=await page.goto(result.url,{waitUntil:'domcontentloaded',timeout:30000});
      await page.waitForTimeout(900);
      const geom=await geometry(page);
      Object.assign(result,{status:res.status(),docWidth:geom.docWidth,h1:geom.h1,h1rect:geom.h1rect,
        overflow:geom.docWidth>w+1,qa:res.status()===200&&Boolean(geom.h1)?'VIEWED':'FAIL'});
      const file=route.replace(/^\//,'').replace(/[^a-zA-Z0-9]+/g,'-')||'home';
      await page.screenshot({path:path.join(out,`production-${file}-${w}.png`)});
    } catch(e){result.qa='NT'; result.error=String(e);}
    report.production.push(result); console.log(JSON.stringify(result));
    await ctx.close();
  }
}
await browser.close();
await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));
console.log('QA report written');
