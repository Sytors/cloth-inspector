(() => {
  "use strict";

  const el = (id) => document.getElementById(id);
  const canvas = el("gl-canvas");
  const viewportWrap = el("viewport-wrap");
  const fileInput = el("file-input");
  const folderInput = el("folder-input");
  const welcomeOverlay = el("welcome-overlay");
  const dropOverlay = el("drop-overlay");
  const loadingOverlay = el("loading-overlay");
  const loadingTitle = el("loading-title");
  const loadingSub = el("loading-sub");
  const hudToolbar = el("hud-toolbar");
  const hudHint = el("hud-hint");
  const sidebar = el("sidebar");
  const drawerHandle = el("drawer-handle");
  const mobileModelName = el("mobile-model-name");
  const mobileDrawerHint = el("mobile-drawer-hint");
  const materialListEl = el("material-list");
  const textureGridEl = el("texture-grid");
  const hiddenListEl = el("hidden-list");
  const hiddenBadgeEl = el("hidden-badge");
  const selectionBar = el("selection-bar");
  const selName = el("sel-name");
  const selMeta = el("sel-meta");
  const selPullout = el("sel-pullout");
  const selPulloutVal = el("sel-pullout-val");
  const selSoloBtn = el("sel-solo");
  const explodeSlider = el("explode-slider");
  const explodeVal = el("explode-val");
  const explodeClothOnly = el("explode-cloth-only");
  const matSearch = el("mat-search");
  const btnUndo = el("btn-undo");
  const btnUndoHidden = el("btn-undo-hidden");
  const toastEl = el("toast");
  const guideBanner = el("guide-banner");
  const guideStepPill = el("guide-step-pill");
  const guideText = el("guide-text");
  const guideNextBtn = el("guide-next");
  const helpModal = el("help-modal");
  const btnReturnViewer = el("btn-return-viewer");

  const GUIDE_KEY = "cloth_inspector_guide_seen_v1";
  const GUIDE_STEPS = [
    "👆 先点一下模型上的衣服或裙子，试试选中独立布片并隐藏 / 单片拉出",
    "💥 拖动「爆炸拆解」或点顶部「原色」，层层拉开看内衬与无阴影原色",
    "🎨 点「贴图取色」标签页，点开任意贴图即可轻触或悬停复制 HEX 色值",
  ];
  let guideIdx = -1;

  const texModal = el("tex-modal");
  const texModalTitle = el("tex-modal-title");
  const texModalSize = el("tex-modal-size");
  const texModalCanvas = el("tex-modal-canvas");
  const colorSwatch = el("color-swatch");
  const colorHex = el("color-hex");
  const colorRgb = el("color-rgb");

  const BG_ORDER = ["dark", "light", "white", "checker"];
  let meta = null;
  let viewer = null;
  let toastTimer = null;
  let modalCtx = null;
  let currentHex = "#FFFFFF";
  let texColorLocked = false;

  const state = {
    renderMode: 0,
    wireframe: false,
    bg: "dark",
    selectedIsland: -1,
    hiddenMats: new Set(),
    hiddenIslands: new Set(),
    ghostMats: new Set(),
    expandedMats: new Set(),
    expandedFullMats: new Set(),
    explode: 0,
    explodeClothOnly: true,
    pullOuts: new Map(),
    undoStack: [],
    soloBackup: null,
    soloMode: null,
    search: "",
  };

  function showToast(msg, duration = 2200) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), duration);
  }

  function showGuideStep(idx) {
    if (idx < 0 || idx >= GUIDE_STEPS.length) {
      dismissGuide(true);
      return;
    }
    guideIdx = idx;
    guideStepPill.textContent = `上手引导 ${idx + 1}/${GUIDE_STEPS.length}`;
    guideText.textContent = GUIDE_STEPS[idx];
    guideNextBtn.textContent = idx === GUIDE_STEPS.length - 1 ? "完成" : "下一步";
    guideBanner.classList.remove("hidden");
  }

  function dismissGuide(markSeen = true) {
    guideIdx = -1;
    guideBanner.classList.add("hidden");
    if (markSeen) {
      try { localStorage.setItem(GUIDE_KEY, "1"); } catch {}
    }
  }

  function maybeStartGuide() {
    let seen = false;
    try { seen = localStorage.getItem(GUIDE_KEY) === "1"; } catch {}
    if (!seen) showGuideStep(0);
  }

  function advanceGuideIfAt(expectedIdx) {
    if (guideIdx === expectedIdx) {
      showGuideStep(expectedIdx + 1);
    }
  }

  function isMobileLayout() {
    return window.innerWidth < 860;
  }

  function setDrawerExpanded(expanded) {
    sidebar.classList.toggle("drawer-collapsed", !expanded);
    mobileDrawerHint.textContent = expanded ? "收起面板 ▼" : "展开面板 ▲";
  }

  function resetModelState() {
    state.selectedIsland = -1;
    state.hiddenMats.clear();
    state.hiddenIslands.clear();
    state.ghostMats.clear();
    state.expandedMats.clear();
    state.expandedFullMats.clear();
    state.explode = 0;
    state.pullOuts.clear();
    state.undoStack = [];
    state.soloBackup = null;
    state.soloMode = null;
    state.search = "";
    explodeSlider.value = "0";
    explodeVal.textContent = "0%";
    matSearch.value = "";
    updateUndoButtons();
  }

  // ─────────────────── Visibility & Undo ───────────────────
  function pushUndo() {
    state.undoStack.push({
      hiddenMats: new Set(state.hiddenMats),
      hiddenIslands: new Set(state.hiddenIslands),
    });
    if (state.undoStack.length > 40) state.undoStack.shift();
    updateUndoButtons();
  }

  function undoHide() {
    const prev = state.undoStack.pop();
    if (!prev) return;
    state.hiddenMats = prev.hiddenMats;
    state.hiddenIslands = prev.hiddenIslands;
    state.soloMode = null;
    state.soloBackup = null;
    updateUndoButtons();
    refreshAllUI();
    viewer?.requestRender();
    showToast("已撤销上次隐藏");
  }

  function updateUndoButtons() {
    const disabled = state.undoStack.length === 0;
    btnUndo.disabled = disabled;
    btnUndoHidden.disabled = disabled;
  }

  function clearSolo() {
    state.soloMode = null;
    state.soloBackup = null;
  }

  function toggleMaterialVisible(mi) {
    pushUndo();
    clearSolo();
    if (state.hiddenMats.has(mi)) state.hiddenMats.delete(mi);
    else state.hiddenMats.add(mi);
    refreshAllUI();
    viewer?.requestRender();
  }

  function toggleIslandVisible(iid) {
    pushUndo();
    clearSolo();
    if (state.hiddenIslands.has(iid)) state.hiddenIslands.delete(iid);
    else state.hiddenIslands.add(iid);
    refreshAllUI();
    viewer?.requestRender();
  }

  function hideSelectedIsland() {
    if (!meta || state.selectedIsland < 0) return;
    const isl = meta.islands[state.selectedIsland];
    pushUndo();
    clearSolo();
    state.hiddenIslands.add(isl.id);
    showToast(`已隐藏: ${isl.name}`);
    state.selectedIsland = -1;
    refreshAllUI();
    viewer?.requestRender();
  }

  function toggleSoloMaterial(mi) {
    if (state.soloMode && state.soloMode.type === "mat" && state.soloMode.id === mi) {
      if (state.soloBackup) {
        state.hiddenMats = new Set(state.soloBackup.hiddenMats);
        state.hiddenIslands = new Set(state.soloBackup.hiddenIslands);
      }
      clearSolo();
      showToast("已退出独显");
    } else {
      if (!state.soloBackup) {
        state.soloBackup = { hiddenMats: new Set(state.hiddenMats), hiddenIslands: new Set(state.hiddenIslands) };
      }
      pushUndo();
      state.hiddenMats.clear();
      state.hiddenIslands.clear();
      for (const m of meta.materials) {
        if (m.index !== mi) state.hiddenMats.add(m.index);
      }
      state.soloMode = { type: "mat", id: mi };
      showToast(`独显材质: ${meta.materials[mi].label}`);
    }
    refreshAllUI();
    viewer?.requestRender();
  }

  function toggleSoloIsland(iid) {
    if (!meta || iid < 0) return;
    if (state.soloMode && state.soloMode.type === "island" && state.soloMode.id === iid) {
      if (state.soloBackup) {
        state.hiddenMats = new Set(state.soloBackup.hiddenMats);
        state.hiddenIslands = new Set(state.soloBackup.hiddenIslands);
      }
      clearSolo();
      showToast("已退出单独查看");
    } else {
      if (!state.soloBackup) {
        state.soloBackup = { hiddenMats: new Set(state.hiddenMats), hiddenIslands: new Set(state.hiddenIslands) };
      }
      pushUndo();
      state.hiddenMats.clear();
      state.hiddenIslands.clear();
      for (const isl of meta.islands) {
        if (isl.id !== iid) state.hiddenIslands.add(isl.id);
      }
      state.soloMode = { type: "island", id: iid };
      showToast(`单独查看: ${meta.islands[iid].name}`);
    }
    refreshAllUI();
    viewer?.requestRender();
  }

  function isolateSelectedInSameMaterial() {
    if (!meta || state.selectedIsland < 0) return;
    const isl = meta.islands[state.selectedIsland];
    const mat = meta.materials[isl.matIndex];
    pushUndo();
    clearSolo();
    for (const otherId of mat.islandIds) {
      if (otherId !== isl.id) state.hiddenIslands.add(otherId);
      else state.hiddenIslands.delete(otherId);
    }
    state.hiddenMats.delete(mat.index);
    showToast(`已仅保留 ${mat.label} 中的 #${isl.localIndex + 1}`);
    refreshAllUI();
    viewer?.requestRender();
  }

  function showAll() {
    if (!meta) return;
    pushUndo();
    clearSolo();
    state.hiddenMats.clear();
    state.hiddenIslands.clear();
    refreshAllUI();
    viewer?.requestRender();
    showToast("已显示全部材质与布片");
  }

  function clothOnly() {
    if (!meta) return;
    pushUndo();
    clearSolo();
    state.hiddenMats.clear();
    state.hiddenIslands.clear();
    let hiddenCount = 0;
    for (const m of meta.materials) {
      if (m.category !== "cloth") {
        state.hiddenMats.add(m.index);
        hiddenCount++;
      }
    }
    refreshAllUI();
    viewer?.requestRender();
    showToast(hiddenCount > 0 ? "已切换为仅看服装" : "当前模型所有材质均归类为服装");
  }

  function selectIsland(iid) {
    state.selectedIsland = iid;
    if (iid >= 0 && meta) {
      state.expandedMats.add(meta.islands[iid].matIndex);
      if (isMobileLayout()) setDrawerExpanded(false);
      advanceGuideIfAt(0);
    }
    refreshSelectionBar();
    renderMaterialList();
    viewer?.requestRender();
  }

  // ─────────────────── UI Rendering ───────────────────
  function refreshAllUI() {
    renderMaterialList();
    renderHiddenList();
    refreshSelectionBar();
  }

  function refreshSelectionBar() {
    if (state.selectedIsland < 0 || !meta) {
      selectionBar.classList.add("hidden");
      return;
    }
    const isl = meta.islands[state.selectedIsland];
    const mat = meta.materials[isl.matIndex];
    selectionBar.classList.remove("hidden");
    selName.textContent = isl.name;
    selMeta.textContent = `${isl.triCount} 面 · ${mat.label}`;
    const pullPct = Math.round((state.pullOuts.get(isl.id) || 0) * 100);
    selPullout.value = String(pullPct);
    selPulloutVal.textContent = `${pullPct}%`;
    const isSolo = state.soloMode && state.soloMode.type === "island" && state.soloMode.id === isl.id;
    selSoloBtn.classList.toggle("active", Boolean(isSolo));
    selSoloBtn.textContent = isSolo ? "取消独显" : "独显";
  }

  function renderMaterialList() {
    if (!meta) { materialListEl.innerHTML = ""; return; }
    const q = state.search.trim().toLowerCase();
    const frag = document.createDocumentFragment();

    for (const mat of meta.materials) {
      const matMatch = !q || mat.label.toLowerCase().includes(q) || mat.nameJp.toLowerCase().includes(q) || mat.nameEn.toLowerCase().includes(q);
      const matchingIslands = q && !matMatch
        ? mat.islandIds.filter((id) => meta.islands[id].name.toLowerCase().includes(q))
        : mat.islandIds;
      if (q && !matMatch && matchingIslands.length === 0) continue;

      const isHidden = state.hiddenMats.has(mat.index);
      const isGhost = state.ghostMats.has(mat.index);
      const isSolo = state.soloMode && state.soloMode.type === "mat" && state.soloMode.id === mat.index;
      const isExpanded = state.expandedMats.has(mat.index) || (q && matchingIslands.length > 0 && !matMatch);

      const item = document.createElement("div");
      item.className = "mat-item" + (isHidden ? " mat-hidden" : "") + (isExpanded ? " expanded" : "") + (isSolo ? " mat-active" : "");

      const header = document.createElement("div");
      header.className = "mat-header";
      header.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        if (state.expandedMats.has(mat.index)) state.expandedMats.delete(mat.index);
        else state.expandedMats.add(mat.index);
        renderMaterialList();
      });

      const chev = document.createElement("span");
      chev.className = "mat-chevron";
      chev.textContent = "▶";

      const info = document.createElement("div");
      info.className = "mat-info";
      const title = document.createElement("div");
      title.className = "mat-title";
      title.textContent = mat.label;
      const sub = document.createElement("div");
      sub.className = "mat-sub";
      sub.textContent = `${mat.islandCount} 块布片 · ${mat.triCount.toLocaleString()} 面`;
      info.append(title, sub);

      const btnGhost = document.createElement("button");
      btnGhost.className = "icon-btn" + (isGhost ? " active" : "");
      btnGhost.title = "半透明透视（看内衬）";
      btnGhost.textContent = "半透";
      btnGhost.addEventListener("click", () => {
        if (state.ghostMats.has(mat.index)) state.ghostMats.delete(mat.index);
        else state.ghostMats.add(mat.index);
        renderMaterialList();
        viewer?.requestRender();
      });

      const btnSolo = document.createElement("button");
      btnSolo.className = "icon-btn" + (isSolo ? " active" : "");
      btnSolo.title = "独显此材质";
      btnSolo.textContent = "独显";
      btnSolo.addEventListener("click", () => toggleSoloMaterial(mat.index));

      const btnEye = document.createElement("button");
      btnEye.className = "icon-btn" + (isHidden ? " off" : "");
      btnEye.title = isHidden ? "显示" : "隐藏";
      btnEye.textContent = isHidden ? "隐" : "显";
      btnEye.addEventListener("click", () => toggleMaterialVisible(mat.index));

      header.append(chev, info, btnGhost, btnSolo, btnEye);
      item.appendChild(header);

      if (isExpanded) {
        const list = document.createElement("div");
        list.className = "island-list";
        const limit = state.expandedFullMats.has(mat.index) || q ? matchingIslands.length : 30;
        const shown = matchingIslands.slice(0, limit);

        for (const iid of shown) {
          const isl = meta.islands[iid];
          const islHidden = state.hiddenIslands.has(iid);
          const row = document.createElement("div");
          row.className = "island-row" + (iid === state.selectedIsland ? " selected" : "") + (islHidden ? " is-hidden" : "");
          row.addEventListener("click", (e) => {
            if (e.target.closest("button")) return;
            selectIsland(iid);
          });
          row.addEventListener("dblclick", (e) => {
            if (e.target.closest("button")) return;
            selectIsland(iid);
            viewer?.focusIsland(iid);
          });

          const nameSpan = document.createElement("span");
          nameSpan.className = "island-name";
          nameSpan.textContent = isl.name + ((state.pullOuts.get(iid) || 0) > 0 ? " (已拉出)" : "");

          const triSpan = document.createElement("span");
          triSpan.className = "island-tris";
          triSpan.textContent = `${isl.triCount}面`;

          const eye = document.createElement("button");
          eye.className = "icon-btn" + (islHidden ? " off" : "");
          eye.textContent = islHidden ? "隐" : "显";
          eye.addEventListener("click", () => toggleIslandVisible(iid));

          row.append(nameSpan, triSpan, eye);
          list.appendChild(row);
        }

        if (matchingIslands.length > limit) {
          const more = document.createElement("button");
          more.className = "show-more-btn";
          more.textContent = `展开全部 ${matchingIslands.length} 块小零件（当前前 ${limit} 块）`;
          more.addEventListener("click", () => {
            state.expandedFullMats.add(mat.index);
            renderMaterialList();
          });
          list.appendChild(more);
        }
        item.appendChild(list);
      }

      frag.appendChild(item);
    }

    materialListEl.innerHTML = "";
    materialListEl.appendChild(frag);
  }

  function renderTextureGrid() {
    if (!meta) { textureGridEl.innerHTML = ""; return; }
    const valid = meta.textures.filter((t) => t.url);
    if (valid.length === 0) {
      textureGridEl.innerHTML = '<div class="hidden-empty" style="grid-column:1/-1">该模型未附带贴图文件</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const tex of valid) {
      const usedBy = meta.materials.filter((m) => m.texIndex === tex.index).map((m) => m.label);
      const card = document.createElement("div");
      card.className = "tex-card";
      card.addEventListener("click", () => openTextureModal(tex));

      const wrap = document.createElement("div");
      wrap.className = "tex-thumb-wrap";
      const img = document.createElement("img");
      img.src = tex.url;
      img.alt = tex.filename;
      img.loading = "lazy";
      wrap.appendChild(img);

      const metaDiv = document.createElement("div");
      metaDiv.className = "tex-card-meta";
      const name = document.createElement("div");
      name.className = "tex-card-name";
      name.textContent = usedBy.length ? usedBy.join(" / ") : tex.filename;
      const sub = document.createElement("div");
      sub.className = "tex-card-sub";
      sub.textContent = tex.filename;
      metaDiv.append(name, sub);

      card.append(wrap, metaDiv);
      frag.appendChild(card);
    }
    textureGridEl.innerHTML = "";
    textureGridEl.appendChild(frag);
  }

  function renderHiddenList() {
    const count = state.hiddenMats.size + state.hiddenIslands.size;
    hiddenBadgeEl.textContent = String(count);
    hiddenBadgeEl.classList.toggle("hidden", count === 0);

    hiddenListEl.innerHTML = "";
    if (!meta || count === 0) {
      hiddenListEl.innerHTML = '<div class="hidden-empty">当前没有隐藏的材质或布片</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    if (state.hiddenMats.size > 0) {
      const lbl = document.createElement("div");
      lbl.className = "hidden-group-label";
      lbl.textContent = `已隐藏材质 (${state.hiddenMats.size})`;
      frag.appendChild(lbl);
      for (const mi of state.hiddenMats) {
        const mat = meta.materials[mi];
        const row = document.createElement("div");
        row.className = "hidden-row";
        const span = document.createElement("span");
        span.textContent = mat.label;
        const btn = document.createElement("button");
        btn.className = "btn-sm";
        btn.textContent = "恢复";
        btn.addEventListener("click", () => toggleMaterialVisible(mi));
        row.append(span, btn);
        frag.appendChild(row);
      }
    }

    if (state.hiddenIslands.size > 0) {
      const lbl = document.createElement("div");
      lbl.className = "hidden-group-label";
      lbl.textContent = `已隐藏布片 (${state.hiddenIslands.size})`;
      frag.appendChild(lbl);
      let shown = 0;
      for (const iid of state.hiddenIslands) {
        if (shown >= 80) {
          const note = document.createElement("div");
          note.className = "hidden-empty";
          note.textContent = `还有 ${state.hiddenIslands.size - shown} 块布片未列出，可点击上方“全部恢复显示”。`;
          frag.appendChild(note);
          break;
        }
        const isl = meta.islands[iid];
        const row = document.createElement("div");
        row.className = "hidden-row";
        const span = document.createElement("span");
        span.textContent = isl.name;
        const btn = document.createElement("button");
        btn.className = "btn-sm";
        btn.textContent = "恢复";
        btn.addEventListener("click", () => toggleIslandVisible(iid));
        row.append(span, btn);
        frag.appendChild(row);
        shown++;
      }
    }
    hiddenListEl.appendChild(frag);
  }

  // ─────────────────── Texture Color Sampler Modal ───────────────────
  function updateColorReadout(r, g, b, a) {
    const hex = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    currentHex = hex;
    colorSwatch.style.background = `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(2)})`;
    colorHex.textContent = hex;
    colorRgb.textContent = `rgb(${r}, ${g}, ${b})`;
  }

  function openTextureModal(tex) {
    texColorLocked = false;
    texModalTitle.textContent = tex.filename;
    texModalSize.textContent = "加载中...";
    texModal.classList.remove("hidden");

    const img = new Image();
    img.onload = () => {
      texModalCanvas.width = img.naturalWidth;
      texModalCanvas.height = img.naturalHeight;
      modalCtx = texModalCanvas.getContext("2d", { willReadFrequently: true });
      modalCtx.clearRect(0, 0, img.naturalWidth, img.naturalHeight);
      modalCtx.drawImage(img, 0, 0);
      texModalSize.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`;
    };
    img.src = tex.url;
  }

  function sampleModalCanvas(clientX, clientY) {
    if (!modalCtx) return;
    const rect = texModalCanvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(texModalCanvas.width - 1, Math.floor((clientX - rect.left) * (texModalCanvas.width / rect.width))));
    const y = Math.max(0, Math.min(texModalCanvas.height - 1, Math.floor((clientY - rect.top) * (texModalCanvas.height / rect.height))));
    const d = modalCtx.getImageData(x, y, 1, 1).data;
    updateColorReadout(d[0], d[1], d[2], d[3]);
  }

  texModalCanvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" && !texColorLocked) sampleModalCanvas(e.clientX, e.clientY);
    else if (e.buttons > 0 || e.pointerType === "touch") sampleModalCanvas(e.clientX, e.clientY);
  });

  texModalCanvas.addEventListener("pointerdown", (e) => {
    sampleModalCanvas(e.clientX, e.clientY);
    if (e.pointerType === "mouse") {
      texColorLocked = !texColorLocked;
      navigator.clipboard?.writeText(currentHex).catch(() => {});
      showToast(texColorLocked ? `已锁定并复制 ${currentHex}` : "已解锁取色");
    } else {
      showToast(`已取色 ${currentHex}`);
    }
  });

  el("btn-copy-hex").addEventListener("click", () => {
    navigator.clipboard?.writeText(currentHex).catch(() => {});
    showToast(`已复制 ${currentHex}`);
  });
  el("tex-modal-close").addEventListener("click", () => texModal.classList.add("hidden"));
  el("tex-modal-backdrop").addEventListener("click", () => texModal.classList.add("hidden"));

  // ─────────────────── Model Loading Pipeline ───────────────────
  function ensureViewer() {
    if (!viewer) {
      viewer = new window.ClothViewer(canvas, state, {
        onPick: (iid) => selectIsland(iid),
      });
    }
    return viewer;
  }

  async function applyParsedModel(parsed) {
    const v = ensureViewer();
    resetModelState();
    meta = parsed.meta;

    const statsText = `${meta.materials.length} 材质 · ${meta.islands.length} 布片 · ${(meta.triCount / 1000).toFixed(1)}k 面`;
    el("model-name").textContent = meta.modelName;
    el("model-stats").textContent = statsText;
    mobileModelName.textContent = `${meta.modelName} · 拆解 / 爆炸 / 取色`;
    document.title = `${meta.modelName} · 3D 布料拆解`;
    btnReturnViewer.classList.remove("hidden");

    welcomeOverlay.classList.add("hidden");
    hudToolbar.classList.remove("hidden");
    hudHint.classList.remove("hidden");
    sidebar.classList.remove("drawer-hidden");
    setDrawerExpanded(false);

    renderMaterialList();
    renderTextureGrid();
    renderHiddenList();

    await v.loadModel(parsed, (msg) => { loadingSub.textContent = msg; });
    loadingOverlay.classList.add("hidden");

    const validTexCount = meta.textures.filter((t) => t.url).length;
    if (meta.textures.length > 0 && validTexCount === 0) {
      showToast("提示：检测到缺少贴图（白模），请传包含贴图的 .zip 或整个文件夹", 4500);
    } else {
      showToast(`已载入 ${meta.modelName}（${meta.islands.length} 块独立布片）`);
    }
    maybeStartGuide();
  }

  async function handleFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    loadingTitle.textContent = "正在本地解析 3D 模型...";
    loadingSub.textContent = "纯浏览器运行，不会上传文件";
    loadingOverlay.classList.remove("hidden");
    try {
      const parsed = await window.ClothParsers.loadFromBrowserFiles(fileList, (msg) => {
        loadingSub.textContent = msg;
      });
      await applyParsedModel(parsed);
    } catch (err) {
      console.error(err);
      loadingOverlay.classList.add("hidden");
      showToast(String(err.message || err));
    }
  }

  async function loadDemo() {
    loadingTitle.textContent = "正在生成分层礼服示例...";
    loadingSub.textContent = "构建多材质独立布片与贴图";
    loadingOverlay.classList.remove("hidden");
    try {
      const parsed = await window.ClothParsers.buildDemoModel();
      await applyParsedModel(parsed);
    } catch (err) {
      console.error(err);
      loadingOverlay.classList.add("hidden");
      showToast(String(err.message || err));
    }
  }

  // Recursive drag-and-drop directory reader (desktop convenience!)
  async function readEntryFiles(entry, prefix = "") {
    if (entry.isFile) {
      return await new Promise((res) => {
        entry.file((file) => {
          Object.defineProperty(file, "webkitRelativePath", { value: prefix + file.name });
          res([file]);
        }, () => res([]));
      });
    }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      const entries = [];
      while (true) {
        const batch = await new Promise((res) => reader.readEntries(res, () => res([])));
        if (!batch.length) break;
        entries.push(...batch);
      }
      const out = [];
      for (const child of entries) {
        out.push(...await readEntryFiles(child, prefix + entry.name + "/"));
      }
      return out;
    }
    return [];
  }

  // ─────────────────── Event Wiring ───────────────────
  el("btn-pick-files").addEventListener("click", () => { fileInput.value = ""; fileInput.click(); });
  el("btn-pick-folder").addEventListener("click", () => { folderInput.value = ""; folderInput.click(); });
  el("btn-open-model").addEventListener("click", () => {
    if (welcomeOverlay.classList.contains("hidden")) {
      welcomeOverlay.classList.remove("hidden");
    } else {
      fileInput.value = "";
      fileInput.click();
    }
  });
  el("btn-load-demo").addEventListener("click", loadDemo);
  btnReturnViewer.addEventListener("click", () => welcomeOverlay.classList.add("hidden"));

  // Onboarding guide & Help modal controls
  guideNextBtn.addEventListener("click", () => showGuideStep(guideIdx + 1));
  el("guide-dismiss").addEventListener("click", () => dismissGuide(true));
  el("btn-help").addEventListener("click", () => helpModal.classList.remove("hidden"));
  el("help-modal-close").addEventListener("click", () => helpModal.classList.add("hidden"));
  el("help-modal-backdrop").addEventListener("click", () => helpModal.classList.add("hidden"));
  el("btn-help-ok").addEventListener("click", () => helpModal.classList.add("hidden"));
  el("btn-replay-guide").addEventListener("click", () => {
    helpModal.classList.add("hidden");
    try { localStorage.removeItem(GUIDE_KEY); } catch {}
    showGuideStep(0);
  });

  fileInput.addEventListener("change", () => handleFiles(fileInput.files));
  folderInput.addEventListener("change", () => handleFiles(folderInput.files));

  // Click outside welcome card returns to loaded model if one exists
  welcomeOverlay.addEventListener("click", (e) => {
    if (e.target === welcomeOverlay && meta) {
      welcomeOverlay.classList.add("hidden");
    }
  });

  // Drag & Drop anywhere on window
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    dropOverlay.classList.remove("hidden");
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.add("hidden");
  });
  window.addEventListener("drop", async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add("hidden");
    const items = e.dataTransfer?.items;
    if (items && items.length && items[0].webkitGetAsEntry) {
      const gathered = [];
      for (const item of items) {
        const entry = item.webkitGetAsEntry();
        if (entry) gathered.push(...await readEntryFiles(entry));
      }
      if (gathered.length) { handleFiles(gathered); return; }
    }
    if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
  });

  // Toolbar controls
  el("view-presets").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-view]");
    if (btn) viewer?.resetView(btn.dataset.view);
  });

  el("render-modes").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-mode]");
    if (!btn) return;
    state.renderMode = Number(btn.dataset.mode);
    document.querySelectorAll("#render-modes .hud-btn").forEach((b) => b.classList.toggle("active", b === btn));
    if (state.renderMode === 1) advanceGuideIfAt(1);
    viewer?.requestRender();
  });

  function setBackground(bg) {
    state.bg = bg;
    viewportWrap.className = "bg-" + bg;
    document.querySelectorAll("#bg-modes .hud-btn").forEach((b) => b.classList.toggle("active", b.dataset.bg === bg));
  }

  el("bg-modes").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bg]");
    if (btn) setBackground(btn.dataset.bg);
  });

  el("btn-cycle-bg").addEventListener("click", () => {
    const next = BG_ORDER[(BG_ORDER.indexOf(state.bg) + 1) % BG_ORDER.length];
    setBackground(next);
    const labels = { dark: "深灰背景", light: "浅灰背景", white: "纯白背景", checker: "棋盘格背景" };
    showToast(labels[next]);
  });

  el("btn-wireframe").addEventListener("click", (e) => {
    state.wireframe = !state.wireframe;
    e.currentTarget.classList.toggle("active", state.wireframe);
    viewer?.requestRender();
  });

  el("btn-toggle-sidebar").addEventListener("click", () => {
    sidebar.classList.toggle("collapsed");
    setTimeout(() => viewer?.requestRender(), 220);
  });

  drawerHandle.addEventListener("click", () => {
    const collapsed = sidebar.classList.contains("drawer-collapsed");
    setDrawerExpanded(collapsed);
  });

  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".tab-panel").forEach((p) => {
        p.classList.toggle("active", p.id === "tab-" + target);
      });
      if (target === "textures") advanceGuideIfAt(2);
    });
  });

  // Sidebar quick actions
  el("btn-show-all").addEventListener("click", showAll);
  el("btn-restore-all").addEventListener("click", showAll);
  el("btn-cloth-only").addEventListener("click", clothOnly);
  btnUndo.addEventListener("click", undoHide);
  btnUndoHidden.addEventListener("click", undoHide);

  explodeSlider.addEventListener("input", () => {
    state.explode = Number(explodeSlider.value) / 100;
    explodeVal.textContent = `${explodeSlider.value}%`;
    if (state.explode > 0.1) advanceGuideIfAt(1);
    viewer?.requestRender();
  });

  explodeClothOnly.addEventListener("change", () => {
    state.explodeClothOnly = explodeClothOnly.checked;
    viewer?.requestRender();
  });

  el("btn-reset-explode").addEventListener("click", () => {
    state.explode = 0;
    state.pullOuts.clear();
    explodeSlider.value = "0";
    explodeVal.textContent = "0%";
    refreshSelectionBar();
    renderMaterialList();
    viewer?.requestRender();
  });

  matSearch.addEventListener("input", () => {
    state.search = matSearch.value;
    renderMaterialList();
  });

  // Floating selection bar actions
  selectionBar.addEventListener("pointerdown", (e) => e.stopPropagation());
  selectionBar.addEventListener("pointerup", (e) => e.stopPropagation());
  el("sel-hide").addEventListener("click", hideSelectedIsland);
  selSoloBtn.addEventListener("click", () => toggleSoloIsland(state.selectedIsland));
  el("sel-focus").addEventListener("click", () => viewer?.focusIsland(state.selectedIsland));
  el("sel-isolate-mat").addEventListener("click", isolateSelectedInSameMaterial);
  el("sel-close").addEventListener("click", () => selectIsland(-1));

  selPullout.addEventListener("input", () => {
    if (state.selectedIsland < 0) return;
    const pct = Number(selPullout.value);
    selPulloutVal.textContent = `${pct}%`;
    if (pct === 0) state.pullOuts.delete(state.selectedIsland);
    else state.pullOuts.set(state.selectedIsland, pct / 100);
    viewer?.requestRender();
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undoHide();
      return;
    }
    const k = e.key.toLowerCase();
    if (k === "h") hideSelectedIsland();
    else if (k === "s" && state.selectedIsland >= 0) toggleSoloIsland(state.selectedIsland);
    else if (k === "f" && state.selectedIsland >= 0) viewer?.focusIsland(state.selectedIsland);
    else if (k === "a") showAll();
    else if (k === "r") viewer?.resetView("reset");
    else if (k === "1") viewer?.resetView("front");
    else if (k === "2") viewer?.resetView("back");
    else if (k === "3") viewer?.resetView("left");
    else if (k === "4") viewer?.resetView("right");
    else if (k === "5") viewer?.resetView("top");
    else if (k === "escape") {
      if (!helpModal.classList.contains("hidden")) helpModal.classList.add("hidden");
      else if (!texModal.classList.contains("hidden")) texModal.classList.add("hidden");
      else if (!welcomeOverlay.classList.contains("hidden") && meta) welcomeOverlay.classList.add("hidden");
      else selectIsland(-1);
    }
  });

  new ResizeObserver(() => viewer?.requestRender()).observe(viewportWrap);

  // Hide mobile drawer initially until model is loaded
  sidebar.classList.add("drawer-hidden");

  // Register offline Service Worker (HTTPS / localhost)
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
})();
