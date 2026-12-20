// 麦田 · 互动巡检视图（#/engage）：国内平台评论台账与混合风控人工接管流
(() => {
  const ST = {
    data: null,
    protocol: null,
    filter: 'all', // all | pending | buying_signal | need_human | replied
    targetId: '',
    loaded: false,
  };

  const INTENT_CN = { buying_signal: '高意向信号', question: '提问求助', general: '普通评论' };
  const INTENT_CLS = { buying_signal: 'crit', question: 'info', general: '' };
  const STATE_CN = { pending: '待回复', replied: '已回复', need_human: '需人工接管', ignored: '已忽略' };
  const STATE_CLS = { pending: 'warn', replied: 'good', need_human: 'crit', ignored: '' };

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

  async function refresh() {
    const [ov, proto] = await Promise.all([
      req('/api/engage/overview'),
      ST.protocol ? ST.protocol : req('/api/engage/protocol').catch(() => null),
    ]);
    ST.data = ov;
    ST.protocol = proto;
    ST.loaded = true;
    repaint();
  }

  function renderInner() {
    const k = ST.data?.kpis || {};
    const targets = ST.data?.targets || [];
    const allComments = ST.data?.comments || [];
    const comments = allComments.filter(c => {
      if (ST.targetId && c.target_id !== ST.targetId) return false;
      if (ST.filter === 'buying_signal') return c.intent === 'buying_signal';
      if (ST.filter === 'need_human') return c.need_human || c.state === 'need_human';
      if (ST.filter === 'pending' || ST.filter === 'replied') return c.state === ST.filter;
      return true;
    });
    const targetMap = Object.fromEntries(targets.map(t => [t.id, t]));
    const proto = ST.protocol;

    return `
      <div class="h1">互动巡检</div>
      <p class="lead">基于 AiToEarn 混合风控策略：API 只读拉取 + 浏览器自动化写操作 + 截图取证 + 高风险人工接管。</p>
      <div class="grid g4" style="margin-bottom:var(--gap)">
        <div class="panel tile"><div class="lab">巡检作品</div><div class="val">${fmt(k.targets ?? 0)}</div><div class="dl">已登记监控</div></div>
        <div class="panel tile"><div class="lab">待回复评论</div><div class="val">${fmt(k.pending ?? 0)}</div><div class="dl">总计 ${fmt(k.total ?? 0)} 条</div></div>
        <div class="panel tile"><div class="lab">高意向信号</div><div class="val">${fmt(k.highIntent ?? 0)}</div><div class="dl">求链接 / 源码 / 购买</div></div>
        <div class="panel tile"><div class="lab">需人工接管</div><div class="val">${fmt(k.needHuman ?? 0)}</div><div class="dl">已回复 ${fmt(k.replied ?? 0)}</div></div>
      </div>

      <div class="panel" style="margin-bottom:var(--gap)">
        <div class="ph"><h3>登记待巡检作品</h3><span class="note">自动识别小红书 / 抖音 / B站 ID 与 xsec_token</span></div>
        <form id="eng-add-target" class="wb-row" style="grid-template-columns:1.5fr 1fr auto;align-items:end">
          <label class="wb-field">作品链接 *<input name="url" required placeholder="https://www.xiaohongshu.com/explore/...?xsec_token=..."></label>
          <label class="wb-field">标题备注<input name="title" placeholder="可选"></label>
          <button type="submit" class="btn pri" style="height:38px">加入巡检</button>
        </form>
        ${targets.length ? `<div class="wb-list" style="margin-top:12px">${targets.map(t => `<div class="wb-item" style="padding:10px 14px;flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap">
          <div class="wb-item-meta">
            ${window.logo ? logo(t.platform) : ''}<b>${esc(t.title || t.work_id || t.url)}</b>
            <span class="wb-badge">${esc(t.work_id || '无ID')}</span>
            ${t.platform === 'xhs' && !t.xsec_token ? '<span class="wb-badge warn">缺 xsec_token</span>' : ''}
            <span class="wb-badge info">${esc(t.strategy || 'hybrid')}</span>
          </div>
          <div class="btns">
            <button type="button" class="btn ${ST.targetId === t.id ? 'pri' : ''}" data-eng-target="${esc(t.id)}">${ST.targetId === t.id ? '取消筛选' : '只看此作品'}</button>
            <a class="btn" href="${esc(t.url)}" target="_blank" rel="noopener">打开原帖</a>
            <button type="button" class="btn" data-eng-del="${esc(t.id)}">移除</button>
          </div>
        </div>`).join('')}</div>` : ''}
      </div>

      <div class="panel" style="margin-bottom:var(--gap)">
        <div class="ph"><h3>评论工作台</h3><span class="note">自动识别「求链接/怎么买/源码」等高意向词</span></div>
        <div class="wb-bar" style="margin-top:0">
          <div class="wb-pills">
            ${[['all', `全部 ${allComments.length}`], ['pending', '待回复'], ['buying_signal', '高意向'], ['need_human', '需人工接管'], ['replied', '已回复']].map(([v, l]) => `<button type="button" class="wb-pill" data-eng-filter="${v}" aria-pressed="${ST.filter === v}">${l}</button>`).join('')}
          </div>
        </div>
        <details style="margin-bottom:14px">
          <summary><b>手动录入 / 批量导入评论 JSON</b></summary>
          <form id="eng-add-comments" class="wb-form" style="margin-top:10px">
            <div class="wb-row">
              <label class="wb-field">所属作品<select name="targetId">${targets.map(t => `<option value="${esc(t.id)}">${esc(t.title || t.work_id || t.url)}</option>`).join('') || '<option value="">请先登记作品</option>'}</select></label>
              <label class="wb-field">单条作者（可选）<input name="author" placeholder="用户名"></label>
            </div>
            <label class="wb-field">评论内容（支持直接粘贴插件抓回的 JSON 数组或单条纯文本）<textarea name="raw" required placeholder='例如：求链接怎么买！ 或 [{"author":"小明","content":"求源码"}]'></textarea></label>
            <div class="btns"><button type="submit" class="btn pri" ${targets.length ? '' : 'disabled'}>导入评论</button></div>
          </form>
        </details>
        <div class="wb-list">${comments.length ? comments.map(c => {
          const tgt = targetMap[c.target_id];
          return `<div class="wb-item">
            <div class="wb-item-head">
              <div class="wb-item-meta">
                ${window.logo ? logo(c.platform) : ''}<b>${esc(c.author || '匿名用户')}</b>
                <span class="wb-badge">L${c.level || 1}</span>
                <span class="wb-badge ${INTENT_CLS[c.intent] || ''}">${esc(INTENT_CN[c.intent] || c.intent)}</span>
                <span class="wb-badge ${STATE_CLS[c.state] || ''}">${esc(STATE_CN[c.state] || c.state)}</span>
                ${c.screenshot_path ? '<span class="wb-badge good">有截图取证</span>' : ''}
              </div>
              <div class="btns">
                ${tgt ? `<a class="btn" href="${esc(tgt.url)}" target="_blank" rel="noopener">原帖</a>` : ''}
                <button type="button" class="btn" data-eng-state="${esc(c.id)}" data-st="replied">标已回复</button>
                <button type="button" class="btn" data-eng-state="${esc(c.id)}" data-st="need_human">转人工</button>
                <button type="button" class="btn" data-eng-state="${esc(c.id)}" data-st="ignored">忽略</button>
              </div>
            </div>
            <div style="font-size:13.5px;color:var(--t1);line-height:1.5">${esc(c.content)}</div>
            <div class="wb-comment-reply">
              <input data-eng-draft-input="${esc(c.id)}" value="${esc(c.draft_reply || '')}" placeholder="输入拟回复文案…">
              <button type="button" class="btn" data-eng-save-draft="${esc(c.id)}">保存草稿</button>
              <button type="button" class="btn pri" data-eng-copy-draft="${esc(c.id)}">复制回复</button>
            </div>
          </div>`;
        }).join('') : '<div class="empty" style="min-height:120px">当前筛选下暂无评论记录。</div>'}</div>
      </div>

      ${proto ? `<details class="panel"><summary><b>混合风控互动协议参考（小红书 / 抖音 API + 自动化 + 抓包样本）</b></summary>
        <div style="margin-top:12px" class="wb-form">
          ${Array.isArray(proto.policy) ? `<div class="wb-list">${proto.policy.map(p => `<div class="wb-item" style="padding:10px 12px;font-size:12.5px"><b>${esc(p.platform || p.name || '')}</b>：${esc(p.rule || p.summary || JSON.stringify(p))}</div>`).join('')}</div>` : ''}
          ${proto.readme ? `<pre class="wb-pre" style="max-height:300px">${esc(proto.readme)}</pre>` : ''}
        </div>
      </details>` : ''}`;
  }

  function repaint() {
    const host = document.getElementById('wb-engage-root');
    if (host) host.innerHTML = renderInner();
  }

  let bound = false;
  function bindEvents() {
    if (bound) return;
    bound = true;
    document.addEventListener('click', async (e) => {
      if (!document.getElementById('wb-engage-root')) return;
      const fl = e.target.closest('[data-eng-filter]');
      if (fl) { ST.filter = fl.dataset.engFilter; repaint(); return; }
      const tg = e.target.closest('[data-eng-target]');
      if (tg) { ST.targetId = ST.targetId === tg.dataset.engTarget ? '' : tg.dataset.engTarget; repaint(); return; }
      const dl = e.target.closest('[data-eng-del]');
      if (dl) {
        if (!confirm('确认移除该巡检作品及其评论记录？')) return;
        try { await req(`/api/engage/targets/${encodeURIComponent(dl.dataset.engDel)}`, 'DELETE'); toast('已移除'); await refresh(); }
        catch (err) { toast(err.message); }
        return;
      }
      const st = e.target.closest('[data-eng-state]');
      if (st) {
        try {
          const id = st.dataset.engState, next = st.dataset.st;
          await req(`/api/engage/comments/${encodeURIComponent(id)}`, 'PATCH', { state: next, need_human: next === 'need_human' ? 1 : 0 });
          toast(`已标记为：${STATE_CN[next] || next}`);
          await refresh();
        } catch (err) { toast(err.message); }
        return;
      }
      const sd = e.target.closest('[data-eng-save-draft]');
      if (sd) {
        const id = sd.dataset.engSaveDraft;
        const val = document.querySelector(`[data-eng-draft-input="${id}"]`)?.value || '';
        try { await req(`/api/engage/comments/${encodeURIComponent(id)}`, 'PATCH', { draft_reply: val }); toast('回复草稿已保存'); await refresh(); }
        catch (err) { toast(err.message); }
        return;
      }
      const cd = e.target.closest('[data-eng-copy-draft]');
      if (cd) {
        const id = cd.dataset.engCopyDraft;
        const val = document.querySelector(`[data-eng-draft-input="${id}"]`)?.value || '';
        if (!val.trim()) { toast('请先输入回复文案'); return; }
        copyText(val, '回复文案已复制');
      }
    });

    document.addEventListener('submit', async (e) => {
      if (!document.getElementById('wb-engage-root')) return;
      if (e.target.id === 'eng-add-target') {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await req('/api/engage/targets', 'POST', { url: fd.get('url'), title: fd.get('title') });
          toast('已加入巡检');
          e.target.reset();
          await refresh();
        } catch (err) { toast(err.message); }
      }
      if (e.target.id === 'eng-add-comments') {
        e.preventDefault();
        const fd = new FormData(e.target);
        const targetId = fd.get('targetId');
        const raw = String(fd.get('raw') || '').trim();
        const author = String(fd.get('author') || '').trim();
        let body = { targetId, comments: [{ author, content: raw }] };
        if (raw.startsWith('[') || raw.startsWith('{')) {
          try { body = { targetId, payload: JSON.parse(raw) }; } catch {}
        }
        try {
          await req('/api/engage/comments', 'POST', body);
          toast('评论已导入');
          e.target.reset();
          await refresh();
        } catch (err) { toast(err.message); }
      }
    });
  }

  window.renderEngageView = () => `<div id="wb-engage-root">${ST.loaded ? renderInner() : '<div class="empty" style="height:40vh">正在加载互动巡检…</div>'}</div>`;
  window.mountEngageView = () => {
    bindEvents();
    refresh().catch(err => {
      const host = document.getElementById('wb-engage-root');
      if (host) host.innerHTML = `<div class="panel empty">加载失败：${esc(err.message)}</div>`;
    });
  };
})();
