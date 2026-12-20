// 麦田 · 创作工具箱视图（#/tools）：平台预检&记忆 / 封面像素预检 / 短链解析&校验 / Prompt 规范库&字幕清洗
(() => {
  const ST = {
    tab: 'preflight', // preflight | image | links | prompts
    rules: null,
    selected: ['xhs', 'douyin', 'bilibili'],
    title: '',
    body: '',
    pfResult: null,
    promptBox: '',
    dualPrompt: '',
    memories: null,
    candidates: [],
    imgPreset: 'xhs-3x4',
    imgGravity: 'se',
    imgFormat: 'jpeg',
    imgMaxKB: '300',
    imgBase64: '',
    imgFileName: '',
    imgPath: '',
    wmPath: '',
    imgResult: null,
    imgHistory: [],
    linksInput: '',
    linksResult: null,
    promptsCatalog: null,
    promptCat: 'all',
    promptQ: '',
    activePromptId: '',
    activePromptText: '',
    subInput: '',
    subOutput: '',
    loaded: false,
  };

  const CAT_CN = { tone: '语气风格', structure: '结构模板', visual: '视觉偏好', taboo: '避坑禁用', cta: '互动引导', platform: '平台习惯' };
  const PRESET_CN = {
    'xhs-3x4': '小红书 3:4 (1242×1660)',
    'bili-16x10': 'B站 16:10 (1146×717)',
    'yt-16x9': 'YouTube 16:9 (1280×720)',
    'douyin-9x16': '抖音 9:16 (1080×1920)',
    'ig-4x5': 'Instagram 4:5 (1080×1350)',
    'wechat-cover': '公众号封面 (900×383)',
    'square-1x1': '方形 1:1 (1080×1080)',
    'original': '保持原尺寸',
  };
  const GRAV_CN = { nw: '左上', n: '上', ne: '右上', w: '左', c: '中', e: '右', sw: '左下', s: '下', se: '右下' };

  async function req(url, method = 'GET', body = null) {
    const opts = { method, headers: {} };
    if (body !== null) {
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(url, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }

  function copyText(txt, msg = '已复制') {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(txt).then(() => toast(msg)).catch(() => toast('复制失败'));
  }

  function parseSubTab() {
    const seg = (location.hash || '').slice(2).split('/')[1];
    if (['preflight', 'image', 'links', 'prompts'].includes(seg)) ST.tab = seg;
  }

  async function initData() {
    const [rules, mem, prm, hist] = await Promise.all([
      ST.rules ? ST.rules : req('/api/tools/platform-rules'),
      req('/api/tools/memories'),
      ST.promptsCatalog ? ST.promptsCatalog : req('/api/tools/prompts'),
      req('/api/tools/image-preflight/history').catch(() => ({ items: [] })),
    ]);
    ST.rules = rules;
    ST.memories = mem;
    ST.promptsCatalog = prm;
    ST.imgHistory = hist.items || [];
    ST.loaded = true;
    await runPreflight();
    repaint();
  }

  async function runPreflight() {
    if (!ST.selected.length) { ST.pfResult = null; return; }
    ST.pfResult = await req('/api/tools/preflight-text', 'POST', {
      platforms: ST.selected,
      title: ST.title,
      body: ST.body,
    }).catch(() => null);
  }

  function renderPreflight() {
    const plats = ST.rules?.platforms || [];
    const pf = ST.pfResult;
    const lim = pf?.limits || {};
    const by = pf?.limitedBy || {};
    const nameOf = (id) => plats.find(p => p.id === id)?.name || id;
    const byTxt = (k) => (by[k] || []).length ? `卡口：${(by[k] || []).map(nameOf).join('、')}` : '';
    const mem = ST.memories || { items: [], activeCount: 0, maxActive: 20 };

    return `
      <div class="panel" style="margin-bottom:var(--gap)">
        <div class="ph"><h3>选择目标平台（自动计算最严交集）</h3><span class="note">已选 ${ST.selected.length} 家</span></div>
        <div class="wb-pills">${plats.map(p => `<button type="button" class="wb-pill" data-tl-plat="${esc(p.id)}" aria-pressed="${ST.selected.includes(p.id)}">${window.logo ? logo(p.id) : ''}${esc(p.name)}</button>`).join('')}</div>
      </div>
      ${pf ? `<div class="grid g4" style="margin-bottom:var(--gap)">
        <div class="panel tile"><div class="lab">标题上限</div><div class="val">${lim.titleMax === 0 ? '无' : fmt(lim.titleMax)}</div><div class="dl">${esc(byTxt('titleMax'))}</div></div>
        <div class="panel tile"><div class="lab">正文上限</div><div class="val">${fmt(lim.bodyMax)}</div><div class="dl">${esc(byTxt('bodyMax'))}</div></div>
        <div class="panel tile"><div class="lab">话题数上限</div><div class="val">${fmt(lim.topicMaxCount)}</div><div class="dl">${esc(byTxt('topicMaxCount'))}</div></div>
        <div class="panel tile"><div class="lab">视频最长 / 大小</div><div class="val" style="font-size:24px">${fmt(lim.videoMaxSec)}s</div><div class="dl">${fmt(lim.videoMaxMB)} MB · ${esc(byTxt('videoMaxSec'))}</div></div>
      </div>` : ''}
      <div class="wb-split">
        <div class="panel wb-form">
          <div class="ph"><h3>标题与正文实时体检</h3><div class="btns"><button type="button" class="btn" id="tl-strip-topics">剥离 #话题</button><button type="button" class="btn" id="tl-run-pf">重新检查</button></div></div>
          <label class="wb-field">
            <div class="wb-meter"><span>标题</span><b class="${lim.titleMax && ST.title.length > lim.titleMax ? 'over' : ''}">${ST.title.length}${lim.titleMax ? ' / ' + lim.titleMax : ''}</b></div>
            <input id="tl-title" value="${esc(ST.title)}" placeholder="输入拟发标题…">
          </label>
          <label class="wb-field">
            <div class="wb-meter"><span>正文（支持 #话题）</span><b class="${lim.bodyMax && ST.body.length > lim.bodyMax ? 'over' : ''}">${ST.body.length}${lim.bodyMax ? ' / ' + lim.bodyMax : ''}</b></div>
            <textarea id="tl-body" style="min-height:160px" placeholder="粘贴正文，系统自动校验各平台字数上限、提取 #话题 与 AI 声明提示…">${esc(ST.body)}</textarea>
          </label>
          ${pf?.topics?.length ? `<div class="wb-item-meta"><span class="lab">已识别话题 (${pf.topics.length})：</span>${pf.topics.map(t => `<span class="wb-badge info">#${esc(t)}</span>`).join('')}</div>` : ''}
          <div class="wb-check-list" id="tl-check-list">
            ${pf ? (pf.items || []).map(it => `<div class="wb-check ${esc(it.level)}">${esc(it.message)}</div>`).join('') || '<div class="wb-check ok">全部已选平台均通过基础字数与话题检查。</div>' : '<div class="empty" style="height:60px">请至少选择一个平台</div>'}
          </div>
        </div>
        <div class="wb-list">
          <div class="panel wb-form">
            <div class="ph"><h3>Prompt 限额无损注入 / 剥离</h3></div>
            <label class="wb-field"><textarea id="tl-prompt-box" style="min-height:84px" placeholder="贴入你的写稿 Prompt，一键注入已选平台的字数限制，二次编辑时可无损剥离…">${esc(ST.promptBox)}</textarea></label>
            <div class="btns">
              <button type="button" class="btn pri" data-tl-pl="inject">注入平台限制</button>
              <button type="button" class="btn" data-tl-pl="strip">无损剥离</button>
              <button type="button" class="btn" id="tl-copy-pbox">复制</button>
            </div>
          </div>
          <div class="panel wb-form">
            <div class="ph"><h3>个人风格偏好记忆（${mem.activeCount}/${mem.maxActive}）</h3><button type="button" class="btn" id="tl-distill">从历史蒸馏</button></div>
            <form id="tl-add-mem" class="wb-row" style="grid-template-columns:110px 1fr auto;align-items:end">
              <select name="category" class="inp" style="height:38px;border-radius:12px;border:1px solid var(--line2)">${Object.entries(CAT_CN).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
              <input name="content" required placeholder="例如：禁止感叹号堆砌，优先用实测数字" style="height:38px;border-radius:12px;border:1px solid var(--line2);padding:0 12px;font:inherit">
              <button type="submit" class="btn pri" style="height:38px">添加</button>
            </form>
            ${ST.candidates.length ? `<div class="wb-list">${ST.candidates.map((c, i) => `<div class="wb-item" style="padding:8px 12px;background:#f7f9fc"><div class="wb-item-head"><span style="font-size:12.5px"><b>[${esc(CAT_CN[c.category] || c.category)}]</b> ${esc(c.content)}</span><button type="button" class="btn" data-tl-adopt="${i}">采纳</button></div></div>`).join('')}</div>` : ''}
            <div class="wb-list" style="max-height:220px;overflow:auto">${(mem.items || []).length ? mem.items.map(m => `
              <div class="wb-item" style="padding:8px 12px;flex-direction:row;align-items:center;justify-content:space-between;opacity:${m.active ? 1 : .5}">
                <span style="font-size:12.5px"><span class="wb-badge" style="margin-right:6px">${esc(CAT_CN[m.category] || m.category)}</span>${esc(m.content)}</span>
                <span class="btns"><button type="button" class="btn" data-tl-mem-toggle="${m.id}" data-active="${m.active ? 0 : 1}">${m.active ? '停用' : '启用'}</button><button type="button" class="btn" data-tl-mem-del="${m.id}">删</button></span>
              </div>`).join('') : '<div class="empty" style="height:60px">暂无风格记忆，可手动添加或点「从历史蒸馏」。</div>'}
            </div>
            <div class="btns"><button type="button" class="btn pri" id="tl-gen-dual">生成双轨防污染策划 Prompt</button>${ST.dualPrompt ? '<button type="button" class="btn" id="tl-copy-dual">复制</button>' : ''}</div>
            ${ST.dualPrompt ? `<pre class="wb-pre" style="max-height:200px">${esc(ST.dualPrompt)}</pre>` : ''}
          </div>
        </div>
      </div>`;
  }

  function renderImage() {
    const r = ST.imgResult;
    return `<div class="wb-split">
      <div class="panel wb-form">
        <div class="ph"><h3>本地像素级封面预检（Pillow · 零 AI 成本）</h3></div>
        <label class="wb-drop" for="tl-img-file">${ST.imgFileName ? `已选择：${esc(ST.imgFileName)}（点击重新选择）` : '点击选择本地图片（PNG / JPG / WebP，≤ 15 MB）'}<input id="tl-img-file" type="file" accept="image/*" hidden></label>
        <label class="wb-field">或直接填本机图片路径（允许目录内）<input id="tl-img-path" value="${esc(ST.imgPath)}" placeholder="F:\\Antigravity\\...\\cover.png"></label>
        <div class="wb-row">
          <label class="wb-field">目标平台比例预设<select id="tl-img-preset">${Object.entries(PRESET_CN).map(([v, l]) => `<option value="${v}" ${ST.imgPreset === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="wb-field">输出格式<select id="tl-img-fmt"><option value="jpeg" ${ST.imgFormat === 'jpeg' ? 'selected' : ''}>JPEG</option><option value="webp" ${ST.imgFormat === 'webp' ? 'selected' : ''}>WebP</option><option value="png" ${ST.imgFormat === 'png' ? 'selected' : ''}>PNG</option></select></label>
          <label class="wb-field">目标体积上限 (KB，0=不限)<input id="tl-img-kb" type="number" min="0" value="${esc(ST.imgMaxKB)}"></label>
        </div>
        <div class="wb-row" style="align-items:start">
          <label class="wb-field">可选水印 / Logo / 二维码路径<input id="tl-wm-path" value="${esc(ST.wmPath)}" placeholder="留空不叠加"></label>
          <div class="wb-field"><span>9 宫格水印锚点</span>
            <div class="wb-grid9">${Object.entries(GRAV_CN).map(([g, l]) => `<button type="button" data-tl-grav="${g}" aria-pressed="${ST.imgGravity === g}">${l}</button>`).join('')}</div>
          </div>
        </div>
        <div class="btns"><button type="button" class="btn pri" id="tl-img-run">执行裁切与压缩</button></div>
      </div>
      <div class="panel wb-form">
        <div class="ph"><h3>处理结果与最近输出</h3></div>
        ${r ? `
          <img class="wb-preview-img" src="${esc(r.previewUrl)}" alt="预检结果">
          <div class="wb-item-meta">
            <span class="wb-badge good">${r.width} × ${r.height}</span>
            <span class="wb-badge">${Math.round((r.originalBytes || 0) / 1024)} KB → <b>${Math.round((r.outputBytes || 0) / 1024)} KB</b></span>
            <span class="wb-badge">质量 ${r.quality ?? '–'}</span>
          </div>
          <div class="btns">
            <a class="btn pri" href="${esc(r.previewUrl)}&download=1">下载图片</a>
            <button type="button" class="btn" id="tl-img-copy">复制保存路径</button>
          </div>` : '<div class="empty" style="height:180px">上传或填入图片路径后点击执行。</div>'}
        ${ST.imgHistory.length ? `<div style="margin-top:8px"><div class="lab" style="margin-bottom:6px">最近导出</div><div class="wb-thumbs">${ST.imgHistory.slice(0, 8).map(h => `<a href="${esc(h.previewUrl)}" target="_blank" rel="noopener"><img src="${esc(h.previewUrl)}" title="${esc(h.name)}"></a>`).join('')}</div></div>` : ''}
      </div>
    </div>`;
  }

  function renderLinks() {
    const items = ST.linksResult?.items || [];
    return `<div class="panel wb-form" style="margin-bottom:var(--gap)">
      <div class="ph"><h3>小红书 / 抖音 / B站 短链还原与 xsec_token 校验</h3><span class="note">带域名白名单 SSRF 防护</span></div>
      <label class="wb-field"><textarea id="tl-links-in" placeholder="每行一条链接（支持 xhslink.com、v.douyin.com、xiaohongshu.com、douyin.com、b23.tv）…">${esc(ST.linksInput)}</textarea></label>
      <div class="btns">
        <button type="button" class="btn pri" data-tl-resolve="1">在线跟踪重定向解析</button>
        <button type="button" class="btn" data-tl-resolve="0">仅离线解析 ID / Token</button>
      </div>
    </div>
    ${items.length ? `<div class="panel"><div class="tw"><table><thead><tr><th>原链接</th><th>平台</th><th>作品 ID</th><th>状态 / 校验</th><th>操作</th></tr></thead><tbody>
      ${items.map(it => `<tr>
        <td style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(it.input)}">${esc(it.input)}</td>
        <td>${window.logo ? logo(it.platform) : ''}${esc(it.platform || '未知')}</td>
        <td class="mono">${esc(it.workId || '–')}</td>
        <td><span class="wb-badge ${it.status === 'ok' ? 'good' : it.ssrfBlocked ? 'crit' : 'warn'}">${esc(it.status)}</span> ${it.warning ? `<small style="color:var(--warn)">${esc(it.warning)}</small>` : ''} ${it.ssrfBlocked ? '<small style="color:var(--crit)">非白名单域名，已拦截外连</small>' : ''}</td>
        <td><button type="button" class="btn" data-tl-copy="${esc(it.url || it.input)}">复制规范链接</button></td>
      </tr>`).join('')}
    </tbody></table></div></div>` : ''}`;
  }

  function renderPrompts() {
    const items = ST.promptsCatalog?.items || [];
    const groups = ST.promptsCatalog?.groups || [];
    const q = ST.promptQ.trim().toLowerCase();
    const filtered = items.filter(it => (ST.promptCat === 'all' || it.category === ST.promptCat) && (!q || it.title.toLowerCase().includes(q) || (it.excerpt || '').toLowerCase().includes(q)));
    return `
      <div class="panel wb-form" style="margin-bottom:var(--gap)">
        <div class="ph"><h3>中文硬/软字幕标点一键清洗</h3><span class="note">源自 AiToEarn working-principles：去句末逗号/句号/顿号，保留 ？! … 《》 与版本号/小数点</span></div>
        <div class="wb-row">
          <label class="wb-field">原始字幕<textarea id="tl-sub-in" placeholder="粘贴待清洗字幕，每行一条…">${esc(ST.subInput)}</textarea></label>
          <label class="wb-field">清洗结果<textarea id="tl-sub-out" readonly placeholder="点击下方按钮清洗…">${esc(ST.subOutput)}</textarea></label>
        </div>
        <div class="btns"><button type="button" class="btn pri" id="tl-sub-run">一键清洗</button><button type="button" class="btn" id="tl-sub-copy">复制结果</button></div>
      </div>
      <div class="wb-split" style="grid-template-columns:300px minmax(0,1fr)">
        <div class="panel wb-form">
          <input class="inp" id="tl-prm-q" placeholder="搜索规范…" value="${esc(ST.promptQ)}" style="height:34px;border-radius:999px;border:1px solid var(--line2);padding:0 12px">
          <div class="wb-pills">
            <button type="button" class="wb-pill" data-prm-cat="all" aria-pressed="${ST.promptCat === 'all'}">全部 ${items.length}</button>
            ${groups.map(g => `<button type="button" class="wb-pill" data-prm-cat="${esc(g.id)}" aria-pressed="${ST.promptCat === g.id}">${esc(g.title)}</button>`).join('')}
          </div>
          <div class="wb-prompt-nav">${filtered.map(it => `<button type="button" class="wb-prompt-btn ${ST.activePromptId === it.id ? 'on' : ''}" data-prm-open="${esc(it.id)}"><b>${esc(it.title)}</b><small>${esc(it.categoryTitle)} · ${(it.bytes / 1024).toFixed(1)} KB</small></button>`).join('')}</div>
        </div>
        <div class="panel wb-form">
          <div class="ph"><h3>${esc(items.find(x => x.id === ST.activePromptId)?.title || '选择左侧规范阅读')}</h3>${ST.activePromptText ? '<button type="button" class="btn pri" id="tl-prm-copy">复制全文</button>' : ''}</div>
          ${ST.activePromptText ? `<pre class="wb-pre" style="max-height:580px">${esc(ST.activePromptText)}</pre>` : '<div class="empty" style="height:260px">已同步归档至 <code>media-ops/references/aitoearn-playbooks/</code>，AI 写稿也可直接调用。</div>'}
        </div>
      </div>`;
  }

  function renderInner() {
    return `
      <div class="h1">创作工具箱</div>
      <p class="lead">从 AiToEarn 提炼的无云端依赖能力：15 平台交集预检、双轨记忆、本地封面像素适配、短链校验与 11 份工业级 Prompt 规范。</p>
      <div class="btns traffic-switch" style="margin-bottom:var(--gap)">
        <button type="button" class="btn" data-tl-tab="preflight" aria-pressed="${ST.tab === 'preflight'}">平台预检 & 记忆</button>
        <button type="button" class="btn" data-tl-tab="image" aria-pressed="${ST.tab === 'image'}">封面像素预检</button>
        <button type="button" class="btn" data-tl-tab="links" aria-pressed="${ST.tab === 'links'}">短链解析 & 校验</button>
        <button type="button" class="btn" data-tl-tab="prompts" aria-pressed="${ST.tab === 'prompts'}">Prompt 规范库 & 字幕清洗</button>
      </div>
      ${ST.tab === 'preflight' ? renderPreflight() : ST.tab === 'image' ? renderImage() : ST.tab === 'links' ? renderLinks() : renderPrompts()}`;
  }

  function repaint() {
    const host = document.getElementById('wb-tools-root');
    if (host) host.innerHTML = renderInner();
  }

  let pfTimer = null;
  let bound = false;
  function bindEvents() {
    if (bound) return;
    bound = true;
    document.addEventListener('input', (e) => {
      if (!document.getElementById('wb-tools-root')) return;
      if (e.target.id === 'tl-title' || e.target.id === 'tl-body') {
        ST.title = $('#tl-title')?.value || '';
        ST.body = $('#tl-body')?.value || '';
        clearTimeout(pfTimer);
        pfTimer = setTimeout(async () => {
          await runPreflight();
          const cl = document.getElementById('tl-check-list');
          if (cl && ST.pfResult) {
            cl.innerHTML = (ST.pfResult.items || []).map(it => `<div class="wb-check ${esc(it.level)}">${esc(it.message)}</div>`).join('') || '<div class="wb-check ok">全部已选平台均通过基础字数与话题检查。</div>';
          }
        }, 280);
      }
      if (e.target.id === 'tl-prompt-box') ST.promptBox = e.target.value;
      if (e.target.id === 'tl-img-path') ST.imgPath = e.target.value;
      if (e.target.id === 'tl-wm-path') ST.wmPath = e.target.value;
      if (e.target.id === 'tl-img-kb') ST.imgMaxKB = e.target.value;
      if (e.target.id === 'tl-links-in') ST.linksInput = e.target.value;
      if (e.target.id === 'tl-sub-in') ST.subInput = e.target.value;
      if (e.target.id === 'tl-prm-q') { ST.promptQ = e.target.value; repaint(); $('#tl-prm-q')?.focus(); }
    });

    document.addEventListener('change', (e) => {
      if (!document.getElementById('wb-tools-root')) return;
      if (e.target.id === 'tl-img-preset') ST.imgPreset = e.target.value;
      if (e.target.id === 'tl-img-fmt') ST.imgFormat = e.target.value;
      if (e.target.id === 'tl-img-file' && e.target.files?.[0]) {
        const f = e.target.files[0];
        ST.imgFileName = f.name;
        const rd = new FileReader();
        rd.onload = () => { ST.imgBase64 = String(rd.result || ''); repaint(); };
        rd.readAsDataURL(f);
      }
    });

    document.addEventListener('click', async (e) => {
      if (!document.getElementById('wb-tools-root')) return;
      const tab = e.target.closest('[data-tl-tab]');
      if (tab) { ST.tab = tab.dataset.tlTab; repaint(); return; }
      const pl = e.target.closest('[data-tl-plat]');
      if (pl) {
        const id = pl.dataset.tlPlat;
        ST.selected = ST.selected.includes(id) ? ST.selected.filter(x => x !== id) : [...ST.selected, id];
        await runPreflight(); repaint(); return;
      }
      if (e.target.closest('#tl-run-pf')) { await runPreflight(); repaint(); toast('体检已刷新'); return; }
      if (e.target.closest('#tl-strip-topics')) {
        try {
          const r = await req('/api/tools/topics', 'POST', { body: ST.body });
          ST.body = r.body; await runPreflight(); repaint(); toast(`已剥离 ${r.topics.length} 个话题`);
        } catch (err) { toast(err.message); }
        return;
      }
      const plAct = e.target.closest('[data-tl-pl]');
      if (plAct) {
        try {
          const r = await req('/api/tools/prompt-limits', 'POST', { action: plAct.dataset.tlPl, prompt: ST.promptBox, platforms: ST.selected });
          ST.promptBox = r.prompt; repaint();
        } catch (err) { toast(err.message); }
        return;
      }
      if (e.target.closest('#tl-copy-pbox')) { copyText(ST.promptBox); return; }
      if (e.target.closest('#tl-distill')) {
        try { const r = await req('/api/tools/memories/distill', 'POST', {}); ST.candidates = r.candidates || []; repaint(); toast(`提取到 ${ST.candidates.length} 条候选偏好`); }
        catch (err) { toast(err.message); }
        return;
      }
      const ad = e.target.closest('[data-tl-adopt]');
      if (ad) {
        const c = ST.candidates[+ad.dataset.tlAdopt];
        if (!c) return;
        try {
          await req('/api/tools/memories', 'POST', { category: c.category, content: c.content, source: 'distill' });
          ST.candidates.splice(+ad.dataset.tlAdopt, 1);
          ST.memories = await req('/api/tools/memories');
          repaint(); toast('已采纳为长期偏好');
        } catch (err) { toast(err.message); }
        return;
      }
      const mt = e.target.closest('[data-tl-mem-toggle]');
      if (mt) {
        try { await req(`/api/tools/memories/${mt.dataset.tlMemToggle}`, 'PATCH', { active: mt.dataset.active === '1' }); ST.memories = await req('/api/tools/memories'); repaint(); }
        catch (err) { toast(err.message); }
        return;
      }
      const md = e.target.closest('[data-tl-mem-del]');
      if (md) {
        try { await req(`/api/tools/memories/${md.dataset.tlMemDel}`, 'DELETE'); ST.memories = await req('/api/tools/memories'); repaint(); }
        catch (err) { toast(err.message); }
        return;
      }
      if (e.target.closest('#tl-gen-dual')) {
        try { const r = await req('/api/tools/dual-track-prompt', 'POST', { platforms: ST.selected, topic: ST.title }); ST.dualPrompt = r.prompt || ''; repaint(); toast('已生成双轨 Prompt'); }
        catch (err) { toast(err.message); }
        return;
      }
      if (e.target.closest('#tl-copy-dual')) { copyText(ST.dualPrompt); return; }
      const gv = e.target.closest('[data-tl-grav]');
      if (gv) { ST.imgGravity = gv.dataset.tlGrav; repaint(); return; }
      if (e.target.closest('#tl-img-run')) {
        if (!ST.imgBase64 && !ST.imgPath.trim()) { toast('请先选择图片或填写本机路径'); return; }
        try {
          toast('正在处理图片…');
          const payload = {
            preset: ST.imgPreset,
            format: ST.imgFormat,
            gravity: ST.imgGravity,
            targetMaxBytes: Math.max(0, Number(ST.imgMaxKB) || 0) * 1024,
            watermarkPath: ST.wmPath.trim() || undefined,
          };
          if (ST.imgBase64) payload.imageBase64 = ST.imgBase64; else payload.inputPath = ST.imgPath.trim();
          ST.imgResult = await req('/api/tools/image-preflight', 'POST', payload);
          const hist = await req('/api/tools/image-preflight/history').catch(() => ({ items: [] }));
          ST.imgHistory = hist.items || [];
          repaint(); toast('处理完成');
        } catch (err) { toast(err.message); }
        return;
      }
      if (e.target.closest('#tl-img-copy') && ST.imgResult?.outputPath) { copyText(ST.imgResult.outputPath); return; }
      const rs = e.target.closest('[data-tl-resolve]');
      if (rs) {
        if (!ST.linksInput.trim()) { toast('请先粘贴链接'); return; }
        try {
          ST.linksResult = await req('/api/tools/resolve-links', 'POST', { text: ST.linksInput, followRedirects: rs.dataset.tlResolve === '1' });
          repaint();
        } catch (err) { toast(err.message); }
        return;
      }
      const cp = e.target.closest('[data-tl-copy]');
      if (cp) { copyText(cp.dataset.tlCopy); return; }
      if (e.target.closest('#tl-sub-run')) {
        try { const r = await req('/api/tools/clean-subtitle', 'POST', { text: ST.subInput }); ST.subOutput = r.text; repaint(); toast('清洗完成'); }
        catch (err) { toast(err.message); }
        return;
      }
      if (e.target.closest('#tl-sub-copy')) { copyText(ST.subOutput); return; }
      const pc = e.target.closest('[data-prm-cat]');
      if (pc) { ST.promptCat = pc.dataset.prmCat; repaint(); return; }
      const po = e.target.closest('[data-prm-open]');
      if (po) {
        try {
          const r = await req(`/api/tools/prompts/${encodeURIComponent(po.dataset.prmOpen)}`);
          ST.activePromptId = po.dataset.prmOpen;
          ST.activePromptText = r.content || r.text || '';
          repaint();
        } catch (err) { toast(err.message); }
        return;
      }
      if (e.target.closest('#tl-prm-copy')) { copyText(ST.activePromptText); return; }
    });

    document.addEventListener('submit', async (e) => {
      if (!document.getElementById('wb-tools-root')) return;
      if (e.target.id === 'tl-add-mem') {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await req('/api/tools/memories', 'POST', { category: fd.get('category'), content: fd.get('content') });
          ST.memories = await req('/api/tools/memories');
          e.target.reset(); repaint(); toast('已添加偏好');
        } catch (err) { toast(err.message); }
      }
    });
  }

  window.renderToolsView = () => {
    parseSubTab();
    return `<div id="wb-tools-root">${ST.loaded ? renderInner() : '<div class="empty" style="height:40vh">正在加载创作工具箱…</div>'}</div>`;
  };
  window.mountToolsView = () => {
    bindEvents();
    initData().catch(err => {
      const host = document.getElementById('wb-tools-root');
      if (host) host.innerHTML = `<div class="panel empty">加载失败：${esc(err.message)}</div>`;
    });
  };
})();
