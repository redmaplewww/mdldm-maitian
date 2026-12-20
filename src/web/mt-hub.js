// 麦田 · 素材投递库视图（#/hub）：直连本机 media_hub.db（图文与素材 / 视频稿件 / 灵感与投递 / 排队发布）
(() => {
  const ST = {
    tab: 'library', // library | videos | ideas | queue
    summary: null,
    lib: null,
    vidLib: null,
    bucket: 'all',
    platform: '',
    kind: '',
    origin: '',
    q: '',
    vidBucket: 'all',
    vidPlatform: '',
    vidQ: '',
    ideaStatus: 'all',
    preview: null,
    brief: null,
    busy: '',
    loaded: false,
  };

  const KIND_CN = { article: '长文', xhs_pack: '小红书包', raw_material: '项目真料', cover: '封面', outline: '大纲', video: '视频' };
  const NON_VIDEO_KINDS = { article: '长文', xhs_pack: '小红书包', raw_material: '项目真料', cover: '封面', outline: '大纲' };
  const STATUS_CN = { unpublished: '未发', draft_pushed: '已推草稿', published: '已发布' };
  const STATUS_CLS = { unpublished: 'warn', draft_pushed: 'info', published: 'good' };
  const IDEA_ST_CN = { new: '新灵感', candidate: '候选', selected: '已开工', drafting: '写作中', done: '已完成', dropped: '已放弃' };
  const ORIGIN_CN = { harvest: '项目投递', manual: '手动', discover: '自动发现', hook_auto: '钩子入库', scan_import: '扫描导入', online_sync: '线上同步' };
  const PL_OPTS = ['zhihu', 'wechat', 'xhs', 'douyin', 'bilibili', 'zsxq', 'multi'];
  const VID_PL_OPTS = ['bilibili', 'douyin', 'xhs', 'channels', 'youtube', 'multi'];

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

  function copyText(txt, msg = '已复制到剪贴板') {
    if (!navigator.clipboard) { toast('浏览器不支持剪贴板'); return; }
    navigator.clipboard.writeText(txt).then(() => toast(msg)).catch(() => toast('复制失败'));
  }

  function pLabel(p) {
    if (p === 'multi') return '多平台';
    if (p === 'zsxq') return '知识星球';
    return (window.PN && PN[p]) || p || '未分';
  }

  function fmtDur(sec) {
    const s = Math.round(Number(sec) || 0);
    if (s <= 0) return '';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
  }

  function fmtSize(bytes) {
    const b = Number(bytes) || 0;
    if (!b) return '';
    if (b >= 1024 * 1024 * 1024) return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (b >= 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
    return Math.round(b / 1024) + ' KB';
  }

  function parseSubTab() {
    const seg = (location.hash || '').slice(2).split('/')[1];
    if (['ideas', 'queue', 'library', 'videos'].includes(seg)) ST.tab = seg;
  }

  function buildLibQuery() {
    const params = new URLSearchParams();
    params.set('exclude_kind', 'video');
    if (ST.bucket && ST.bucket !== 'all') params.set('bucket', ST.bucket);
    if (ST.platform) params.set('platform', ST.platform);
    if (ST.kind) params.set('kind', ST.kind);
    if (ST.origin) params.set('origin', ST.origin);
    if (ST.q.trim()) params.set('q', ST.q.trim());
    params.set('limit', '150');
    return params.toString();
  }

  function buildVidQuery() {
    const params = new URLSearchParams();
    params.set('kind', 'video');
    if (ST.vidBucket && ST.vidBucket !== 'all') params.set('bucket', ST.vidBucket);
    if (ST.vidPlatform) params.set('platform', ST.vidPlatform);
    if (ST.vidQ.trim()) params.set('q', ST.vidQ.trim());
    params.set('limit', '200');
    return params.toString();
  }

  async function refreshAll() {
    const [sum, lib, vidLib] = await Promise.all([
      req('/api/media-hub/summary'),
      req('/api/media-hub/library?' + buildLibQuery()),
      req('/api/media-hub/library?' + buildVidQuery()),
    ]);
    ST.summary = sum;
    ST.lib = lib;
    ST.vidLib = vidLib;
    ST.loaded = true;
    repaint();
  }

  async function refreshLibraryOnly() {
    ST.lib = await req('/api/media-hub/library?' + buildLibQuery());
    repaint();
  }

  async function refreshVideosOnly() {
    ST.vidLib = await req('/api/media-hub/library?' + buildVidQuery());
    repaint();
  }

  function renderVideos() {
    const k = ST.summary?.kpis || {};
    const items = ST.vidLib?.items || [];
    const totalV = k.videoTotal ?? items.length;
    const unpubV = k.videoUnpublished ?? 0;
    const pubV = Math.max(0, totalV - unpubV);
    const buckets = [
      ['all', `全部视频 ${totalV}`],
      ['unpublished', `待发 ${unpubV}`],
      ['published', `已发布 ${pubV}`],
    ];
    const playSvg = `<svg viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z"/></svg>`;
    const cards = items.length ? `<div class="wb-video-wall">${items.map(it => {
      const vm = it.videoMeta || {};
      const dur = fmtDur(vm.durationSec);
      const resTag = vm.height >= 1080 ? '1080p' : vm.height >= 720 ? '720p' : (vm.width ? `${vm.width}×${vm.height}` : '');
      const durLabel = [dur, resTag].filter(Boolean).join(' · ') || '点击预览';
      const isVert = vm.width && vm.height && vm.height > vm.width;
      const thumbUrl = `/api/media-hub/library/${encodeURIComponent(it.id)}/thumb`;
      const stCls = STATUS_CLS[it.publish_status] || '';
      const subText = it.summary || it.folderHint || (it.primary_path ? it.primary_path.split(/[\\/]/).slice(-3, -1).join(' / ') : '');
      return `<button type="button" class="panel wb-video-card" data-hub-preview="${esc(it.id)}">
        <div class="wb-video-thumb${isVert ? ' vertical' : ''}">
          <img src="${thumbUrl}" loading="lazy" alt="${esc(it.title)}" onerror="this.style.display='none'">
          <span class="wb-video-play">${playSvg}</span>
          ${vm.aspect ? `<span class="wb-video-ratio">${esc(vm.aspect)}</span>` : ''}
          <span class="wb-video-dur">${esc(durLabel)}</span>
        </div>
        <div class="tx">
          <h3>${esc(it.title)}</h3>
          ${subText ? `<div class="folder" title="${esc(it.primary_path || '')}">${esc(subText)}</div>` : ''}
          <div class="mt">
            ${window.logo ? logo(it.platform) : ''}<span class="wb-badge">${esc(pLabel(it.platform))}</span>
            <span class="wb-badge ${stCls}">${esc(STATUS_CN[it.publish_status] || it.publish_status)}</span>
            ${vm.sizeBytes ? `<span class="wb-badge">${esc(fmtSize(vm.sizeBytes))}</span>` : ''}
            ${it.cover_path ? '<span class="wb-badge info">含封面</span>' : ''}
            ${(it.extra_paths || []).length ? `<span class="wb-badge">配套 ${it.extra_paths.length}</span>` : ''}
          </div>
        </div>
      </button>`;
    }).join('')}</div>` : '<div class="panel empty" style="min-height:180px">当前筛选下没有视频稿件。</div>';

    return `
      <div class="wb-bar">
        <div class="wb-pills">${buckets.map(([id, label]) => `<button type="button" class="wb-pill" data-vid-bucket="${id}" aria-pressed="${ST.vidBucket === id}">${esc(label)}</button>`).join('')}</div>
        <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn pri" id="hub-warm-thumbs" ${ST.busy ? 'disabled' : ''}>${ST.busy === 'warm-thumbs' ? '正在抽帧与读取时长…' : '生成/刷新全部缩略图'}</button>
          <button type="button" class="btn" data-hub-mops="library-scan" ${ST.busy ? 'disabled' : ''}>${ST.busy === 'library-scan' ? '扫描中…' : '扫描新视频'}</button>
        </div>
      </div>
      <div class="wb-bar">
        <input class="inp grow" id="vid-q" placeholder="搜索视频标题、目录名、项目…" value="${esc(ST.vidQ)}">
        <select id="vid-platform"><option value="">全部平台</option>${VID_PL_OPTS.map(p => `<option value="${p}" ${ST.vidPlatform === p ? 'selected' : ''}>${esc(pLabel(p))}</option>`).join('')}</select>
        <button type="button" class="btn" id="vid-search-btn">筛选</button>
      </div>
      ${cards}
      ${renderPreviewModal()}`;
  }

  function renderLibrary() {
    const k = ST.summary?.kpis || {};
    const items = ST.lib?.items || [];
    const buckets = [
      ['all', `全部图文/素材 ${(k.libraryTotal ?? 0) - (k.videoTotal ?? 0)}`],
      ['unpublished', `未发`],
      ['unpublished_local', `本地未发`],
      ['draft_pushed', `已推草稿 ${k.libraryDraftPushed ?? 0}`],
      ['published', `已发布`],
    ];
    const cards = items.length ? `<div class="wall">${items.map(it => {
      const stCls = STATUS_CLS[it.publish_status] || '';
      const hasThumb = Boolean(it.cover_path || (it.extra_paths || []).some(p => /\.(png|jpe?g|webp|gif)$/i.test(p)));
      const thumbUrl = hasThumb ? `/api/media-hub/library/${encodeURIComponent(it.id)}/thumb` : '';
      const subText = it.summary || it.folderHint || '';
      return `<button type="button" class="panel wb-poster" data-hub-preview="${esc(it.id)}">
        <div class="im" style="${thumbUrl ? `background-image:url('${thumbUrl}')` : ''}">${thumbUrl ? '' : esc(KIND_CN[it.content_kind] || '素材')}</div>
        <div class="tx">
          <div class="wb-item-meta">${window.logo ? logo(it.platform) : ''}<span>${esc(pLabel(it.platform))}</span>${it.project_tag ? `· <span>${esc(it.project_tag)}</span>` : ''}</div>
          <h3>${esc(it.title)}</h3>
          ${subText ? `<div class="sub">${esc(subText)}</div>` : ''}
          <div class="mt">
            <span class="wb-badge ${stCls}">${esc(STATUS_CN[it.publish_status] || it.publish_status)}</span>
            <span class="wb-badge">${esc(KIND_CN[it.content_kind] || it.content_kind)}</span>
            ${it.source_skill === 'media-harvest' ? '<span class="wb-badge info">项目真料</span>' : ''}
          </div>
        </div>
      </button>`;
    }).join('')}</div>` : '<div class="panel empty" style="min-height:180px">当前筛选下没有素材。</div>';

    return `
      <div class="wb-bar">
        <div class="wb-pills">${buckets.map(([id, label]) => `<button type="button" class="wb-pill" data-hub-bucket="${id}" aria-pressed="${ST.bucket === id}">${esc(label)}</button>`).join('')}</div>
        <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn" data-hub-mops="library-scan" ${ST.busy ? 'disabled' : ''}>${ST.busy === 'library-scan' ? '扫描中…' : '扫描同步素材库'}</button>
        </div>
      </div>
      <div class="wb-bar">
        <input class="inp grow" id="hub-q" placeholder="搜索标题、摘要、项目标签…" value="${esc(ST.q)}">
        <select id="hub-platform"><option value="">全部平台</option>${PL_OPTS.map(p => `<option value="${p}" ${ST.platform === p ? 'selected' : ''}>${esc(pLabel(p))}</option>`).join('')}</select>
        <select id="hub-kind"><option value="">全部类型（不含视频）</option>${Object.entries(NON_VIDEO_KINDS).map(([v, l]) => `<option value="${v}" ${ST.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select id="hub-origin"><option value="">全部来源</option>${Object.entries(ORIGIN_CN).map(([v, l]) => `<option value="${v}" ${ST.origin === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <button type="button" class="btn pri" id="hub-search-btn">筛选</button>
      </div>
      <details class="panel" style="margin-bottom:var(--gap)">
        <summary><b>手动录入素材</b></summary>
        <form id="hub-add-lib" class="wb-form" style="margin-top:12px">
          <div class="wb-row">
            <label class="wb-field">标题 *<input name="title" required maxlength="120" placeholder="例如：LAMMPS 势函数拟合实测真料"></label>
            <label class="wb-field">平台<select name="platform">${PL_OPTS.map(p => `<option value="${p}">${esc(pLabel(p))}</option>`).join('')}</select></label>
            <label class="wb-field">类型<select name="content_kind">${Object.entries(KIND_CN).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
            <label class="wb-field">项目标签<input name="project_tag" placeholder="可选，如 redmaple"></label>
          </div>
          <div class="wb-row">
            <label class="wb-field">主文件路径（Markdown/视频/目录）<input name="primary_path" placeholder="C:\\Users\\...\\material.md"></label>
            <label class="wb-field">封面图路径<input name="cover_path" placeholder="可选，.png / .jpg"></label>
          </div>
          <label class="wb-field">客观摘要<textarea name="summary" placeholder="2-4 句客观陈述"></textarea></label>
          <div class="btns"><button type="submit" class="btn pri">保存到素材库</button></div>
        </form>
      </details>
      ${cards}
      ${renderPreviewModal()}`;
  }

  function renderPreviewModal() {
    if (!ST.preview) return '';
    const { item, textPreview, textSourceName = '', assets = [], video = null } = ST.preview;
    const imgs = assets.map((a, i) => ({ ...a, idx: a.idx ?? i })).filter(a => a.isImage && a.exists && a.idx != null);
    const vm = video?.meta || {};
    return `<div class="wb-modal-bg" data-hub-close-preview>
      <div class="wb-modal" role="dialog" aria-label="${esc(item.title)}">
        <div class="wb-item-head" style="margin-bottom:12px">
          <div>
            <div class="wb-item-meta" style="margin-bottom:4px">
              <span class="wb-badge ${STATUS_CLS[item.publish_status] || ''}">${esc(STATUS_CN[item.publish_status] || item.publish_status)}</span>
              <span class="wb-badge">${esc(KIND_CN[item.content_kind] || item.content_kind)}</span>
              <span class="wb-badge">${esc(pLabel(item.platform))}</span>
              ${item.project_tag ? `<span class="wb-badge">${esc(item.project_tag)}</span>` : ''}
              ${item.folderHint ? `<span class="wb-badge info">${esc(item.folderHint)}</span>` : ''}
              <span style="color:var(--t3)">${esc(item.id)}</span>
            </div>
            <h3 style="margin:0;font-size:19px">${esc(item.title)}</h3>
          </div>
          <button type="button" class="btn" data-hub-close-preview>关闭</button>
        </div>
        ${video?.exists ? `
          <video class="wb-video-player" controls preload="metadata" playsinline poster="${esc(video.posterUrl)}" src="${esc(video.streamUrl)}"></video>
          <div class="wb-item-meta" style="margin-bottom:12px">
            ${vm.durationSec ? `<span class="wb-badge good">时长 ${esc(fmtDur(vm.durationSec))}</span>` : ''}
            ${vm.width ? `<span class="wb-badge">${vm.width} × ${vm.height}${vm.fps ? ' · ' + vm.fps + 'fps' : ''}</span>` : ''}
            ${vm.aspect ? `<span class="wb-badge">${esc(vm.aspect)}</span>` : ''}
            ${video.size ? `<span class="wb-badge">${esc(fmtSize(video.size))}</span>` : ''}
            ${vm.codec ? `<span class="wb-badge">${esc(vm.codec.toUpperCase())}</span>` : ''}
          </div>` : ''}
        ${item.summary ? `<p style="margin:0 0 12px;color:var(--t2);font-size:13.5px">${esc(item.summary)}</p>` : ''}
        <div class="btns" style="margin-bottom:14px;flex-wrap:wrap">
          ${['unpublished', 'draft_pushed', 'published'].map(s => `<button type="button" class="btn ${item.publish_status === s ? 'pri' : ''}" data-hub-lib-status="${esc(item.id)}" data-status="${s}">${STATUS_CN[s]}</button>`).join('')}
          ${item.primary_path ? `<button type="button" class="btn" data-hub-open="${esc(item.id)}">打开所在目录</button>` : ''}
          ${item.primary_path ? `<button type="button" class="btn" data-hub-copy="${esc(item.primary_path)}">复制路径</button>` : ''}
          ${item.external_url && /^https?:\/\//.test(item.external_url) ? `<a class="btn" href="${esc(item.external_url)}" target="_blank" rel="noopener">打开外链</a>` : ''}
        </div>
        ${imgs.length ? `<div style="margin-bottom:14px"><div class="lab" style="margin-bottom:6px">真料图片 (${imgs.length})</div><div class="wb-thumbs">${imgs.map(g => `<a href="/api/media-hub/library/${encodeURIComponent(item.id)}/thumb?idx=${g.idx}" target="_blank" rel="noopener"><img src="/api/media-hub/library/${encodeURIComponent(item.id)}/thumb?idx=${g.idx}" alt="${esc(g.name)}"></a>`).join('')}</div></div>` : ''}
        ${assets.length ? `<div style="margin-bottom:14px"><div class="lab" style="margin-bottom:6px">关联文件 (${assets.length})</div><div class="wb-list">${assets.map(a => `<div class="wb-item" style="padding:8px 12px;flex-direction:row;align-items:center;justify-content:space-between;gap:8px"><span style="font-size:12.5px;word-break:break-all">${esc(a.name)} ${a.size ? `<small style="color:var(--t3)">(${esc(fmtSize(a.size))})</small>` : ''} ${a.exists ? '' : '<span class="wb-badge warn">缺失</span>'}</span><button type="button" class="btn" data-hub-copy="${esc(a.path)}">复制</button></div>`).join('')}</div></div>` : ''}
        ${textPreview ? `<div><div class="lab" style="margin-bottom:6px">配套文案 / 正文预览${textSourceName ? ` · ${esc(textSourceName)}` : ''}</div><pre class="wb-pre">${esc(textPreview)}</pre></div>` : (video?.exists ? '<div class="note" style="font-size:12.5px;color:var(--t3)">未在同目录发现配套文案/字幕文件，可直接点上方「打开所在目录」查看。</div>' : '<div class="empty" style="height:80px">无可读文本正文</div>')}
      </div>
    </div>`;
  }

  function renderIdeas() {
    const all = ST.summary?.ideas || [];
    const list = ST.ideaStatus === 'all' ? all : ST.ideaStatus === 'harvest' ? all.filter(i => i.origin === 'harvest') : all.filter(i => i.status === ST.ideaStatus);
    return `
      <div class="panel" style="margin-bottom:var(--gap)">
        <div class="ph"><h3>3 秒快记灵感 / 投递线索</h3><span class="note">实时写入 media_hub.db，与 mops CLI 互通</span></div>
        <form id="hub-add-idea" class="wb-form">
          <label class="wb-field"><textarea name="raw_text" required placeholder="记下一句话想法、实验发现或话题…" style="min-height:68px"></textarea></label>
          <div class="wb-row">
            <label class="wb-field">标题（可选，默认取首句）<input name="title" maxlength="64"></label>
            <label class="wb-field">项目标签<input name="project_tag" placeholder="如 redmaple / lammps"></label>
            <label class="wb-field">证据/截图路径（可选，逗号分隔）<input name="evidence_paths" placeholder="绝对路径"></label>
          </div>
          <div class="wb-pills" id="hub-idea-plats">${['xhs', 'zhihu', 'wechat', 'bilibili', 'douyin', 'zsxq'].map(p => `<button type="button" class="wb-pill" data-idea-plat="${p}" aria-pressed="${p === 'xhs' ? 'true' : 'false'}">${esc(pLabel(p))}</button>`).join('')}</div>
          <div class="btns">
            <button type="submit" class="btn pri">存入灵感池</button>
            <button type="button" class="btn" data-hub-mops="discover-scan" ${ST.busy ? 'disabled' : ''}>${ST.busy === 'discover-scan' ? '扫描中…' : '5 源发现扫描'}</button>
            <button type="button" class="btn" data-hub-mops="discover-digest" ${ST.busy ? 'disabled' : ''}>${ST.busy === 'discover-digest' ? '整理中…' : '信号归档为候选'}</button>
          </div>
        </form>
      </div>
      ${ST.brief ? `<div class="panel" style="margin-bottom:var(--gap);border:1px solid rgba(0,113,227,.3)"><div class="ph"><h3>《选题开工卡》</h3><div class="btns"><button type="button" class="btn pri" data-hub-copy="${esc(ST.brief)}">复制开工卡</button><button type="button" class="btn" data-hub-close-brief>收起</button></div></div><pre class="wb-pre">${esc(ST.brief)}</pre></div>` : ''}
      <div class="wb-bar">
        <div class="wb-pills">${[['all', `全部 ${all.length}`], ['harvest', `项目投递 ${all.filter(i => i.origin === 'harvest').length}`], ['new', '新灵感'], ['candidate', '候选'], ['selected', '已开工'], ['dropped', '已放弃']].map(([v, l]) => `<button type="button" class="wb-pill" data-idea-filter="${v}" aria-pressed="${ST.ideaStatus === v}">${l}</button>`).join('')}</div>
      </div>
      <div class="wb-list">${list.length ? list.map(i => {
        const plats = Array.isArray(i.platforms) ? i.platforms : String(i.platforms || '').split(',').filter(Boolean);
        return `
        <div class="wb-item">
          <div class="wb-item-head">
            <div>
              <div class="wb-item-title">${esc(i.title || i.raw_text)}</div>
              <div class="wb-item-meta" style="margin-top:4px">
                ${i.origin === 'harvest' ? '<span class="wb-badge info">项目投递真料</span>' : `<span class="wb-badge">${esc(ORIGIN_CN[i.origin] || i.origin)}</span>`}
                <span class="wb-badge ${i.status === 'selected' ? 'good' : i.status === 'dropped' ? '' : 'warn'}">${esc(IDEA_ST_CN[i.status] || i.status)}</span>
                ${i.score ? `<span class="wb-badge">分值 ${i.score}</span>` : ''}
                ${i.project_tag ? `<span class="wb-badge">${esc(i.project_tag)}</span>` : ''}
                ${plats.map(p => `<span class="wb-badge">${esc(pLabel(String(p).trim()))}</span>`).join('')}
                <span style="color:var(--t3)">${esc(i.id)}</span>
              </div>
            </div>
            <div class="btns">
              <button type="button" class="btn pri" data-idea-pick="${esc(i.id)}">生成开工卡</button>
              ${i.status !== 'dropped' ? `<button type="button" class="btn" data-idea-drop="${esc(i.id)}">放弃</button>` : ''}
            </div>
          </div>
          ${i.angle ? `<div style="font-size:13px;color:var(--t2)">${esc(i.angle)}</div>` : ''}
          ${i.drop_reason ? `<div style="font-size:12px;color:var(--t3)">放弃原因：${esc(i.drop_reason)}</div>` : ''}
        </div>`;
      }).join('') : '<div class="panel empty" style="min-height:140px">暂无灵感记录。</div>'}
      </div>`;
  }

  function renderQueue() {
    const q = ST.summary?.queue || [];
    const groups = {};
    for (const item of q) {
      const day = (item.scheduled_at || '未排期').slice(0, 10);
      (groups[day] ||= []).push(item);
    }
    const days = Object.keys(groups).sort();
    return `
      <div class="wb-bar">
        <button type="button" class="btn pri" data-hub-mops="queue-plan" ${ST.busy ? 'disabled' : ''}>${ST.busy === 'queue-plan' ? '排档中…' : '自动排档 (plan)'}</button>
        <button type="button" class="btn" data-hub-mops="queue-run-due" ${ST.busy ? 'disabled' : ''}>${ST.busy === 'queue-run-due' ? '执行中…' : '执行到期队列 (run-due)'}</button>
        <span class="note" style="margin-left:auto">共 ${q.length} 条队列记录</span>
      </div>
      ${days.length ? days.map(day => `<div class="panel" style="margin-bottom:var(--gap)">
        <div class="ph"><h3>${esc(day)}</h3><span class="note">${groups[day].length} 条</span></div>
        <div class="wb-list">${groups[day].map(it => `<div class="wb-item">
          <div class="wb-item-head">
            <div>
              <div class="wb-item-title">${esc(it.title)}</div>
              <div class="wb-item-meta" style="margin-top:4px">
                ${window.logo ? logo(it.platform) : ''}<span class="wb-badge">${esc(pLabel(it.platform))}</span>
                <span class="wb-badge ${it.gate_passed ? 'good' : 'warn'}">${it.gate_passed ? '门禁通过' : '未过门禁'}</span>
                <span class="wb-badge ${it.status === 'published' ? 'good' : it.status === 'failed' ? 'crit' : 'info'}">${esc(it.status)}</span>
                <span style="color:var(--t3)">${esc(it.id)}</span>
              </div>
            </div>
            <div class="btns">
              ${it.status !== 'published' ? `<button type="button" class="btn pri" data-queue-done="${esc(it.id)}">标记已发</button>` : ''}
            </div>
          </div>
          ${it.last_error ? `<div style="font-size:12px;color:var(--crit)">${esc(it.last_error)}</div>` : ''}
        </div>`).join('')}</div>
      </div>`).join('') : '<div class="panel empty" style="min-height:140px">排队队列为空。</div>'}`;
  }

  function renderInner() {
    const k = ST.summary?.kpis || {};
    const nonVidTotal = Math.max(0, (k.libraryTotal ?? 0) - (k.videoTotal ?? 0));
    const unavail = ST.summary && !ST.summary.available ? `<div class="panel empty" style="margin-bottom:var(--gap);min-height:90px">未检测到 media_hub.db（${esc(ST.summary.dbPath || '')}），请先通过 <code>mops harvest</code> 或在 config.json 配置 <code>mediaHubDb</code>。</div>` : '';
    return `
      <div class="h1">素材投递库</div>
      <p class="lead">直连本机 <code>media_hub.db</code>，与 <code>media-harvest</code> / <code>mops CLI</code> 实时共享，零重复存储。</p>
      ${unavail}
      <div class="grid g4" style="margin-bottom:var(--gap)">
        <div class="panel tile"><div class="lab">图文与素材</div><div class="val">${fmt(nonVidTotal)}</div><div class="dl">含小红书包 / 长文 / 真料</div></div>
        <div class="panel tile" style="cursor:pointer" data-hub-tab="videos"><div class="lab">视频稿件</div><div class="val">${fmt(k.videoTotal ?? 0)}</div><div class="dl">待发 ${fmt(k.videoUnpublished ?? 0)} · 支持在线播放</div></div>
        <div class="panel tile"><div class="lab">项目投递 / 灵感</div><div class="val">${fmt(k.ideasTotal ?? 0)}</div><div class="dl">真料 ${fmt(k.harvestCount ?? 0)} · 信号 ${fmt(k.rawSignals ?? 0)}</div></div>
        <div class="panel tile"><div class="lab">待发队列</div><div class="val">${fmt(k.queueReady ?? 0)}</div><div class="dl">已排期 ${fmt(k.queueScheduled ?? 0)} · 已发 ${fmt(k.queuePublished ?? 0)}</div></div>
      </div>
      <div class="btns traffic-switch" style="margin-bottom:8px">
        <button type="button" class="btn" data-hub-tab="library" aria-pressed="${ST.tab === 'library'}">图文与素材 (${fmt(nonVidTotal)})</button>
        <button type="button" class="btn" data-hub-tab="videos" aria-pressed="${ST.tab === 'videos'}">视频稿件 (${fmt(k.videoTotal ?? 0)})</button>
        <button type="button" class="btn" data-hub-tab="ideas" aria-pressed="${ST.tab === 'ideas'}">灵感与投递 (${fmt(k.ideasTotal ?? 0)})</button>
        <button type="button" class="btn" data-hub-tab="queue" aria-pressed="${ST.tab === 'queue'}">排队发布 (${fmt(k.queueReady ?? 0)})</button>
      </div>
      ${ST.tab === 'library' ? renderLibrary() : ST.tab === 'videos' ? renderVideos() : ST.tab === 'ideas' ? renderIdeas() : renderQueue()}`;
  }

  function repaint() {
    const host = document.getElementById('wb-hub-root');
    if (host) host.innerHTML = renderInner();
  }

  let bound = false;
  function bindEvents() {
    if (bound) return;
    bound = true;
    document.addEventListener('click', async (e) => {
      if (!document.getElementById('wb-hub-root')) return;
      const tab = e.target.closest('[data-hub-tab]');
      if (tab) { ST.tab = tab.dataset.hubTab; repaint(); return; }
      const bkt = e.target.closest('[data-hub-bucket]');
      if (bkt) { ST.bucket = bkt.dataset.hubBucket; await refreshLibraryOnly().catch(err => toast(err.message)); return; }
      const vbkt = e.target.closest('[data-vid-bucket]');
      if (vbkt) { ST.vidBucket = vbkt.dataset.vidBucket; await refreshVideosOnly().catch(err => toast(err.message)); return; }
      if (e.target.closest('#hub-search-btn')) {
        ST.q = $('#hub-q')?.value || '';
        ST.platform = $('#hub-platform')?.value || '';
        ST.kind = $('#hub-kind')?.value || '';
        ST.origin = $('#hub-origin')?.value || '';
        await refreshLibraryOnly().catch(err => toast(err.message));
        return;
      }
      if (e.target.closest('#vid-search-btn')) {
        ST.vidQ = $('#vid-q')?.value || '';
        ST.vidPlatform = $('#vid-platform')?.value || '';
        await refreshVideosOnly().catch(err => toast(err.message));
        return;
      }
      if (e.target.closest('#hub-warm-thumbs')) {
        ST.busy = 'warm-thumbs'; repaint();
        try {
          const r = await req('/api/media-hub/videos/warm-thumbs', 'POST', {});
          toast(`缩略图处理完成：新生成 ${r.processed}，已有 ${r.skipped}${r.failed ? `，失败 ${r.failed}` : ''}`);
          await refreshVideosOnly();
        } catch (err) { toast(err.message); }
        finally { ST.busy = ''; repaint(); }
        return;
      }
      const pv = e.target.closest('[data-hub-preview]');
      if (pv) {
        try { ST.preview = await req(`/api/media-hub/library/${encodeURIComponent(pv.dataset.hubPreview)}/preview`); repaint(); }
        catch (err) { toast(err.message); }
        return;
      }
      if (e.target.matches('[data-hub-close-preview]')) { ST.preview = null; repaint(); return; }
      const ls = e.target.closest('[data-hub-lib-status]');
      if (ls) {
        try {
          const id = ls.dataset.hubLibStatus, st = ls.dataset.status;
          const url = st === 'published' ? (prompt('可选：填写已发布外链 URL（留空跳过）') || '') : '';
          await req(`/api/media-hub/library/${encodeURIComponent(id)}/status`, 'PATCH', { publish_status: st, external_url: url });
          toast('状态已更新');
          ST.preview = await req(`/api/media-hub/library/${encodeURIComponent(id)}/preview`);
          await refreshAll();
        } catch (err) { toast(err.message); }
        return;
      }
      const op = e.target.closest('[data-hub-open]');
      if (op) {
        try { await req(`/api/media-hub/library/${encodeURIComponent(op.dataset.hubOpen)}/open-folder`, 'POST'); toast('已在资源管理器打开'); }
        catch (err) { toast(err.message); }
        return;
      }
      const cp = e.target.closest('[data-hub-copy]');
      if (cp) { copyText(cp.dataset.hubCopy); return; }
      const ip = e.target.closest('[data-idea-plat]');
      if (ip) { ip.setAttribute('aria-pressed', ip.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); return; }
      const ifl = e.target.closest('[data-idea-filter]');
      if (ifl) { ST.ideaStatus = ifl.dataset.ideaFilter; repaint(); return; }
      const pickBtn = e.target.closest('[data-idea-pick]');
      if (pickBtn) {
        try {
          const res = await req(`/api/media-hub/ideas/${encodeURIComponent(pickBtn.dataset.ideaPick)}/pick`, 'POST', {});
          ST.brief = res.brief || JSON.stringify(res, null, 2);
          toast('已标记为开工并生成《选题开工卡》');
          await refreshAll();
        } catch (err) { toast(err.message); }
        return;
      }
      const dropBtn = e.target.closest('[data-idea-drop]');
      if (dropBtn) {
        const reason = prompt('放弃原因（可选）');
        if (reason === null) return;
        try { await req(`/api/media-hub/ideas/${encodeURIComponent(dropBtn.dataset.ideaDrop)}/drop`, 'POST', { reason }); toast('已放弃'); await refreshAll(); }
        catch (err) { toast(err.message); }
        return;
      }
      if (e.target.closest('[data-hub-close-brief]')) { ST.brief = null; repaint(); return; }
      const qd = e.target.closest('[data-queue-done]');
      if (qd) {
        const external_url = prompt('可选：已发布外链 URL（留空跳过）') || '';
        try { await req(`/api/media-hub/queue/${encodeURIComponent(qd.dataset.queueDone)}/done`, 'POST', { external_url }); toast('已标记为已发布'); await refreshAll(); }
        catch (err) { toast(err.message); }
        return;
      }
      const ma = e.target.closest('[data-hub-mops]');
      if (ma) {
        const action = ma.dataset.hubMops;
        ST.busy = action; repaint();
        try {
          const res = await req('/api/media-hub/mops-action', 'POST', { action });
          toast(res.ok ? `完成：${action}` : `失败：${(res.stderr || res.stdout || '').slice(0, 80)}`);
          await refreshAll();
        } catch (err) { toast(err.message); }
        finally { ST.busy = ''; repaint(); }
      }
    });

    document.addEventListener('submit', async (e) => {
      if (!document.getElementById('wb-hub-root')) return;
      if (e.target.id === 'hub-add-lib') {
        e.preventDefault();
        const fd = new FormData(e.target);
        const body = Object.fromEntries(fd.entries());
        try { await req('/api/media-hub/library', 'POST', body); toast('已录入素材库'); e.target.reset(); await refreshAll(); }
        catch (err) { toast(err.message); }
      }
      if (e.target.id === 'hub-add-idea') {
        e.preventDefault();
        const fd = new FormData(e.target);
        const platforms = [...document.querySelectorAll('#hub-idea-plats [aria-pressed="true"]')].map(b => b.dataset.ideaPlat);
        const ev = String(fd.get('evidence_paths') || '').split(/[,，\n]/).map(s => s.trim()).filter(Boolean);
        try {
          await req('/api/media-hub/ideas', 'POST', {
            raw_text: fd.get('raw_text'),
            title: fd.get('title'),
            project_tag: fd.get('project_tag'),
            platforms,
            evidence_paths: ev,
          });
          toast('灵感已存入');
          e.target.reset();
          await refreshAll();
        } catch (err) { toast(err.message); }
      }
    });
  }

  window.renderHubView = () => {
    parseSubTab();
    return `<div id="wb-hub-root">${ST.loaded ? renderInner() : '<div class="empty" style="height:40vh">正在加载素材投递库…</div>'}</div>`;
  };
  window.mountHubView = () => {
    bindEvents();
    refreshAll().catch(err => {
      const host = document.getElementById('wb-hub-root');
      if (host) host.innerHTML = `<div class="panel empty">加载失败：${esc(err.message)}</div>`;
    });
  };
})();
