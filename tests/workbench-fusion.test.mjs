import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(import.meta.dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maitian-fusion-'));
const KEY = 'test-key-fusion-987654';
const ALLOW_DIR = path.join(TMP, 'allow');
const OUT_DIR = path.join(TMP, 'data');
const CFG_PATH = path.join(TMP, 'config.json');
const HUB_DB = path.join(OUT_DIR, 'hub.db');
const MOPS_DB = path.join(TMP, 'media_hub.db');
fs.mkdirSync(ALLOW_DIR, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

// Create a sample markdown + 800x600 PNG + 100x100 watermark PNG via Pillow
const SAMPLE_MD = path.join(ALLOW_DIR, 'material.md');
const SAMPLE_PNG = path.join(ALLOW_DIR, 'sample.png');
const SAMPLE_WM = path.join(ALLOW_DIR, 'wm.png');
fs.writeFileSync(SAMPLE_MD, '# 实测真料\n\n这是融合验收测试正文。\n', 'utf8');
execFileSync('python', ['-c', `
from PIL import Image
Image.new('RGB', (800, 600), (20, 110, 220)).save(r'${SAMPLE_PNG}')
Image.new('RGBA', (100, 100), (255, 255, 255, 180)).save(r'${SAMPLE_WM}')
`]);

fs.writeFileSync(CFG_PATH, JSON.stringify({
  name: '麦田测试',
  rootPath: ALLOW_DIR,
  driver: 'direct',
  keepAlive: [],
  disabled: [],
  web: { host: '127.0.0.1', port: 0, key: KEY },
  mediaHubDb: MOPS_DB,
}, null, 2), 'utf8');

let serverProc = null;
let BASE = '';
const COOKIE = `mt_key=${KEY}`;

async function api(p, { method = 'GET', body, headers = {}, auth = true } = {}) {
  const h = { ...headers };
  if (auth) h.cookie = COOKIE;
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, headers: r.headers, text, json };
}

before(async () => {
  serverProc = spawn(process.execPath, ['-e', `
    import('./src/web.mjs').then(m => {
      const srv = m.startWeb();
      srv.on('listening', () => console.log('PORT:' + srv.address().port));
    });
  `], {
    cwd: ROOT,
    env: {
      ...process.env,
      MAITIAN_CONFIG: CFG_PATH,
      MAITIAN_DB: HUB_DB,
      MAITIAN_DATA: OUT_DIR,
      MOPS_DB_PATH: MOPS_DB,
      MOPS_ALLOW_ROOTS: ALLOW_DIR,
      MAITIAN_NO_OPEN: '1',
      MAITIAN_NOW: '2026-12-17T08:00:00+08:00',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  BASE = await new Promise((resolve, reject) => {
    let err = '';
    const timer = setTimeout(() => reject(new Error('server timeout: ' + err)), 10000);
    serverProc.stdout.on('data', d => {
      const m = String(d).match(/PORT:(\d+)/);
      if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); }
    });
    serverProc.stderr.on('data', d => { err += String(d); });
    serverProc.on('exit', c => { clearTimeout(timer); reject(new Error(`server exited ${c}: ${err}`)); });
  });
});

after(async () => {
  if (serverProc && !serverProc.killed) {
    const closed = new Promise(r => serverProc.once('exit', r));
    serverProc.kill('SIGTERM');
    await Promise.race([closed, new Promise(r => setTimeout(r, 2000))]);
  }
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
});

describe('Maitian Unified Workbench Fusion (TC-00..TC-08)', () => {
  it('TC-00: topbar nav links, 401 auth gate, and static JS serving', async () => {
    const mtJs = fs.readFileSync(path.join(ROOT, 'src/web/mt.js'), 'utf8');
    const boardHtml = fs.readFileSync(path.join(ROOT, 'src/web/board.html'), 'utf8');
    for (const href of ['/p#/hub', '/p#/tools', '/p#/engage', '/p#/calendar', '/p#/system']) {
      assert.ok(mtJs.includes(href), `mt.js missing ${href}`);
      assert.ok(boardHtml.includes(href), `board.html missing ${href}`);
    }
    for (const p of ['/api/media-hub/summary', '/api/tools/platform-rules', '/api/engage/overview', '/api/calendar-events']) {
      const r = await api(p, { auth: false });
      assert.equal(r.status, 401, `${p} should require auth`);
    }
    for (const js of ['mt-hub.js', 'mt-tools.js', 'mt-engage.js']) {
      const r = await api(`/static/${js}`);
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type') || '', /javascript/);
    }
  });

  it('TC-01: media-hub CRUD, preview, thumb allowlist, status protection & CSRF', async () => {
    // Ideas
    const cr = await api('/api/media-hub/ideas', { method: 'POST', body: { raw_text: '测试灵感一行', platforms: ['xhs', 'zhihu'] } });
    assert.equal(cr.status, 200);
    const ideaId = cr.json.item?.id || cr.json.id;
    assert.match(ideaId, /^IDEA-/);
    const pk = await api(`/api/media-hub/ideas/${ideaId}/pick`, { method: 'POST', body: {} });
    assert.equal(pk.status, 200);
    assert.ok(pk.json.brief && pk.json.brief.includes('测试灵感'));
    const dr = await api(`/api/media-hub/ideas/${ideaId}/drop`, { method: 'POST', body: { reason: '重复' } });
    assert.equal(dr.status, 200);

    // Library
    const lr = await api('/api/media-hub/library', {
      method: 'POST',
      body: { title: '测试素材卡', content_kind: 'raw_material', platform: 'xhs', primary_path: SAMPLE_MD, cover_path: SAMPLE_PNG, summary: '客观摘要' },
    });
    assert.equal(lr.status, 200);
    const libId = lr.json.item?.id || lr.json.id;
    assert.match(libId, /^LIB-/);
    const fp = lr.json.item?.fingerprint || lr.json.fingerprint;

    const pv = await api(`/api/media-hub/library/${libId}/preview`);
    assert.equal(pv.status, 200);
    assert.match(pv.json.textPreview, /实测真料/);

    const th = await api(`/api/media-hub/library/${libId}/thumb`);
    assert.equal(th.status, 200);
    assert.match(th.headers.get('content-type') || '', /image\/png/);

    // Status upgrade & downgrade protection
    const st = await api(`/api/media-hub/library/${libId}/status`, { method: 'PATCH', body: { publish_status: 'published', external_url: 'https://example.com/1' } });
    assert.equal(st.status, 200);
    await api('/api/media-hub/library', {
      method: 'POST',
      body: { fingerprint: fp, title: '测试素材卡', publish_status: 'unpublished', primary_path: SAMPLE_MD },
    });
    const list = await api('/api/media-hub/library?q=测试素材卡');
    assert.equal(list.json.items[0].publish_status, 'published');

    // Cross-site POST rejected
    const csrf = await api('/api/media-hub/ideas', { method: 'POST', body: { raw_text: 'x' }, headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(csrf.status, 403);

    // Queue done
    const db = new DatabaseSync(MOPS_DB);
    db.prepare(`INSERT INTO queue_items(id, platform, title, status, created_at, updated_at) VALUES('Q-20261217-001','xhs','队列测试','ready','2026-12-17','2026-12-17')`).run();
    db.close();
    const qd = await api('/api/media-hub/queue/Q-20261217-001/done', { method: 'POST', body: { external_url: 'https://example.com/q' } });
    assert.equal(qd.status, 200);
  });

  it('TC-02: calendar events 2026 & upcoming hotspots', async () => {
    const r = await api('/api/calendar-events?start=2026-01-01&end=2026-01-05');
    assert.equal(r.status, 200);
    assert.ok(r.json.days['2026-01-01'].festivals.some(f => f.name === '元旦'));
    const r2 = await api('/api/calendar-events?start=2026-12-14&end=2027-01-10');
    assert.ok(Array.isArray(r2.json.upcomingHotspots) && r2.json.upcomingHotspots.length > 0);
  });

  it('TC-03: 15-platform rules, intersection preflight, topics, prompt limits & subtitle clean', async () => {
    const rr = await api('/api/tools/platform-rules');
    assert.equal(rr.status, 200);
    assert.ok(rr.json.platforms.length >= 15);

    const pf = await api('/api/tools/preflight-text', {
      method: 'POST',
      body: { platforms: ['xhs', 'channels'], title: '这是一个超过二十个字的超级长测试标题啊啊啊', body: '## 标题\n正文内容 #AI #小红书 #测试' },
    });
    assert.equal(pf.status, 200);
    assert.equal(pf.json.limits.titleMax, 16);
    assert.deepEqual(pf.json.limitedBy.titleMax, ['channels']);
    assert.deepEqual(pf.json.topics, ['AI', '小红书', '测试']);

    const orig = '请帮我写一篇笔记，介绍本地工具。';
    const inj = await api('/api/tools/prompt-limits', { method: 'POST', body: { action: 'inject', prompt: orig, platforms: ['xhs'] } });
    assert.ok(inj.json.prompt.length > orig.length);
    const str = await api('/api/tools/prompt-limits', { method: 'POST', body: { action: 'strip', prompt: inj.json.prompt } });
    assert.equal(str.json.prompt, orig);

    const sub = await api('/api/tools/clean-subtitle', {
      method: 'POST',
      body: { text: '今天我们聊一下AI工具，\n版本号是v2.5，你知道吗？\n非常好用。' },
    });
    assert.equal(sub.json.text, '今天我们聊一下AI工具\n版本号是v2.5 你知道吗？\n非常好用');
  });

  it('TC-04: style memories 20-cap, distill & dual-track prompt', async () => {
    let lastId = null;
    for (let i = 1; i <= 20; i++) {
      const r = await api('/api/tools/memories', { method: 'POST', body: { category: 'tone', content: `偏好${i}` } });
      assert.equal(r.status, 200);
      lastId = r.json.item?.id || r.json.id;
    }
    const over = await api('/api/tools/memories', { method: 'POST', body: { category: 'tone', content: '第21条' } });
    assert.equal(over.status, 400);

    const crossDel = await api(`/api/tools/memories/${lastId}`, { method: 'DELETE', headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(crossDel.status, 403);

    const dist = await api('/api/tools/memories/distill', { method: 'POST', body: {} });
    assert.equal(dist.status, 200);
    assert.ok(Array.isArray(dist.json.candidates));

    const dual = await api('/api/tools/dual-track-prompt', { method: 'POST', body: { platforms: ['xhs'], topic: '测试' } });
    assert.equal(dual.status, 200);
    assert.ok(dual.json.prompt.includes('偏好1'));
  });

  it('TC-05: Pillow image preflight crop, watermark, targetMaxBytes & traversal block', async () => {
    const r = await api('/api/tools/image-preflight', {
      method: 'POST',
      body: { inputPath: SAMPLE_PNG, watermarkPath: SAMPLE_WM, preset: 'xhs-3x4', gravity: 'se', format: 'jpeg', targetMaxBytes: 50000 },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.width, 1242);
    assert.equal(r.json.height, 1660);
    assert.ok(r.json.outputBytes <= 50000);
    const img = await api(r.json.previewUrl);
    assert.equal(img.status, 200);
    assert.match(img.headers.get('content-type') || '', /image\/jpeg/);
    const bad = await api('/api/tools/image-preflight/file?name=../../config.json');
    assert.ok([400, 403].includes(bad.status));
  });

  it('TC-06: link resolver & SSRF guard', async () => {
    const r = await api('/api/tools/resolve-links', {
      method: 'POST',
      body: {
        followRedirects: false,
        urls: [
          'https://www.xiaohongshu.com/explore/65a1b2c3d4e5f60001234567',
          'https://www.xiaohongshu.com/explore/65a1b2c3d4e5f60001234567?xsec_token=AB12345',
          'https://www.douyin.com/video/7345678901234567890',
        ],
      },
    });
    assert.equal(r.json.items[0].status, 'LINK_ERROR');
    assert.equal(r.json.items[1].status, 'ok');
    assert.equal(r.json.items[1].xsecToken, 'AB12345');
    assert.equal(r.json.items[2].platform, 'douyin');
    assert.equal(r.json.items[2].workId, '7345678901234567890');

    const ssrf = await api('/api/tools/resolve-links', {
      method: 'POST',
      body: { followRedirects: true, urls: ['http://127.0.0.1:8787/secret'] },
    });
    assert.equal(ssrf.json.items[0].ssrfBlocked, true);
  });

  it('TC-07: 11 prompt playbooks catalog, search & traversal block', async () => {
    const r = await api('/api/tools/prompts');
    assert.equal(r.status, 200);
    assert.equal(r.json.items.length, 11);
    const doc = await api('/api/tools/prompts/video-prompt-rules.md');
    assert.equal(doc.status, 200);
    assert.ok((doc.json.content || doc.json.text || '').length > 100);
    const bad = await api('/api/tools/prompts/..%2F..%2Fconfig.json');
    assert.ok([400, 403, 404].includes(bad.status));
  });

  it('TC-08: engage targets, auto-intent comments, need_human & protocol', async () => {
    const tr = await api('/api/engage/targets', {
      method: 'POST',
      body: { url: 'https://www.xiaohongshu.com/explore/65a1b2c3d4e5f60001234567?xsec_token=TK1', title: '测试笔记' },
    });
    assert.equal(tr.status, 200);
    const targetId = tr.json.target?.id || tr.json.item?.id || tr.json.id;

    const cm = await api('/api/engage/comments', {
      method: 'POST',
      body: {
        targetId,
        comments: [
          { author: 'A', content: '求链接怎么买？' },
          { author: 'B', content: '请问报错怎么解决？' },
        ],
      },
    });
    assert.equal(cm.status, 200);
    const ov = await api('/api/engage/overview');
    assert.equal(ov.json.kpis.targets, 1);
    assert.equal(ov.json.kpis.highIntent, 1);
    const c1 = ov.json.comments.find(c => c.intent === 'buying_signal');
    assert.ok(c1);

    const up = await api(`/api/engage/comments/${c1.id}`, {
      method: 'PATCH',
      body: { draft_reply: '已私信', state: 'need_human', need_human: 1 },
    });
    assert.equal(up.status, 200);

    const proto = await api('/api/engage/protocol');
    assert.equal(proto.status, 200);
    assert.ok(proto.json.readme || proto.json.policy);
  });
});
