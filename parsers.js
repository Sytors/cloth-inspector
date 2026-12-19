(() => {
  "use strict";

  // ─────────────────── Helpers & Classification ───────────────────
  const KNOWN_MAT_LABELS = {
    MI_AshleyDefault_C_Body01_A: ["服装主层 A", "cloth"],
    MI_AshleyDefault_C_Body01_B01: ["服装主层 B1", "cloth"],
    MI_AshleyDefault_C_Body01_B02: ["服装主层 B2", "cloth"],
    MI_AshleyDefault_C_Body01_C: ["蕾丝与配饰 C", "cloth"],
    MI_AshleyDefault_C_Special01_A: ["特殊饰件", "cloth"],
    MI_AshleyDefault_C_Hat01_A: ["帽子", "cloth"],
    MI_AshleyDefault_C_Hair01_A01: ["后发", "hair"],
    MI_AshleyDefault_C_Hair01_A02: ["前发 / 刘海", "hair"],
    MI_AshleyDefault_C_Skin01_A: ["身体皮肤", "body"],
    MI_AshleyDefault_C_Face01_A: ["面部", "head"],
    MI_AshleyDefault_C_Pupil01_A: ["瞳孔", "head"],
    MI_AshleyDefault_C_IrisRing01_A: ["虹膜环", "head"],
    MI_AshleyDefault_C_LashShadow01_A: ["睫毛阴影", "head"],
    MI_AshleyDefault_C_Cornea01_A: ["角膜反光", "head"],
  };

  function classifyMaterial(nameJp, nameEn) {
    if (KNOWN_MAT_LABELS[nameJp]) return KNOWN_MAT_LABELS[nameJp];
    if (KNOWN_MAT_LABELS[nameEn]) return KNOWN_MAT_LABELS[nameEn];
    const display = nameJp || nameEn || "未命名材质";
    const low = `${nameJp} ${nameEn}`.toLowerCase();
    if (/(hair|髪|头发|刘海|前发|后发|bangs)/.test(low)) return [display, "hair"];
    if (/(face|eye|pupil|iris|lash|cornea|brow|mouth|tongue|teeth|顔|目|瞳|眉|睫|脸|面)/.test(low)) return [display, "head"];
    if (/(skin|肌|皮肤|素体|mannequin|人台)/.test(low)) return [display, "body"];
    return [display, "cloth"];
  }

  function normPath(p) {
    return String(p || "").replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "").toLowerCase();
  }

  function baseName(p) {
    const s = String(p || "").replace(/\\/g, "/");
    const i = s.lastIndexOf("/");
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function guessImageMime(filename) {
    const ext = baseName(filename).split(".").pop().toLowerCase();
    if (ext === "png") return "image/png";
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "webp") return "image/webp";
    if (ext === "bmp") return "image/bmp";
    if (ext === "gif") return "image/gif";
    return "application/octet-stream";
  }

  function decodeBytesSafe(bytes, encoding, fatal = false) {
    try {
      return new TextDecoder(encoding, { fatal }).decode(bytes);
    } catch {
      return null;
    }
  }

  // ─────────────────── Native ZIP Extractor ───────────────────
  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("当前浏览器版本过低，不支持 ZIP 解压（需要 iOS 16.4+ / Chrome 80+）。");
    }
    const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function extractZip(arrayBuffer, onProgress) {
    const bytes = new Uint8Array(arrayBuffer);
    const dv = new DataView(arrayBuffer);
    const len = bytes.length;

    // Locate End of Central Directory (0x06054b50)
    const minPos = Math.max(0, len - 65557);
    let eocd = -1;
    for (let i = len - 22; i >= minPos; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("不是有效的 ZIP 压缩包");

    const cdCount = dv.getUint16(eocd + 10, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    if (cdOffset >= len) throw new Error("不支持 ZIP64 或压缩包损坏");

    const entries = [];
    let ptr = cdOffset;

    for (let i = 0; i < cdCount; i++) {
      if (ptr + 46 > len || dv.getUint32(ptr, true) !== 0x02014b50) break;
      const flags = dv.getUint16(ptr + 8, true);
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const commentLen = dv.getUint16(ptr + 32, true);
      const localOff = dv.getUint32(ptr + 42, true);

      const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + nameLen);
      ptr += 46 + nameLen + extraLen + commentLen;

      let primaryName = null;
      const altNames = [];
      if (flags & 0x0800) {
        primaryName = decodeBytesSafe(nameBytes, "utf-8") || "";
      } else {
        const u8 = decodeBytesSafe(nameBytes, "utf-8", true);
        if (u8 !== null) {
          primaryName = u8;
        } else {
          const gbk = decodeBytesSafe(nameBytes, "gb18030");
          const sjis = decodeBytesSafe(nameBytes, "shift-jis");
          primaryName = gbk || sjis || decodeBytesSafe(nameBytes, "utf-8") || "";
          if (gbk && gbk !== primaryName) altNames.push(gbk);
          if (sjis && sjis !== primaryName) altNames.push(sjis);
        }
      }

      if (!primaryName || primaryName.endsWith("/") || primaryName.startsWith("__MACOSX/") || primaryName.includes("/._")) {
        continue;
      }

      if (localOff + 30 > len || dv.getUint32(localOff, true) !== 0x04034b50) continue;
      const lhNameLen = dv.getUint16(localOff + 26, true);
      const lhExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lhNameLen + lhExtraLen;
      if (dataStart + compSize > len) continue;

      let outBytes;
      if (method === 0) {
        outBytes = bytes.slice(dataStart, dataStart + compSize);
      } else if (method === 8) {
        outBytes = await inflateRaw(bytes.subarray(dataStart, dataStart + compSize));
      } else {
        continue;
      }

      entries.push({ name: primaryName, altNames, data: outBytes });
      if (onProgress && i % 5 === 0) {
        onProgress(`正在解压 ZIP (${i + 1}/${cdCount})...`);
      }
    }

    return entries;
  }

  // ─────────────────── Pure-JS TGA Decoder ───────────────────
  async function decodeTgaToBlobUrl(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const idLen = bytes[0];
    const imageType = bytes[2];
    const width = dv.getUint16(12, true);
    const height = dv.getUint16(14, true);
    const bpp = bytes[16];
    const desc = bytes[17];
    const topOrigin = !!(desc & 0x20);
    const bytesPerPx = bpp >> 3;

    if ((imageType !== 2 && imageType !== 10) || (bytesPerPx !== 3 && bytesPerPx !== 4) || width <= 0 || height <= 0) {
      return null;
    }

    const rgba = new Uint8ClampedArray(width * height * 4);
    let src = 18 + idLen;
    let px = 0;
    const total = width * height;

    const writePx = (idx, b, g, r, a) => {
      const x = idx % width;
      const rawY = (idx / width) | 0;
      const y = topOrigin ? rawY : height - 1 - rawY;
      const o = (y * width + x) * 4;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = a;
    };

    if (imageType === 2) {
      while (px < total && src + bytesPerPx <= bytes.length) {
        const b = bytes[src], g = bytes[src + 1], r = bytes[src + 2];
        const a = bytesPerPx === 4 ? bytes[src + 3] : 255;
        src += bytesPerPx;
        writePx(px++, b, g, r, a);
      }
    } else {
      while (px < total && src < bytes.length) {
        const hdr = bytes[src++];
        const count = (hdr & 0x7f) + 1;
        if (hdr & 0x80) {
          const b = bytes[src], g = bytes[src + 1], r = bytes[src + 2];
          const a = bytesPerPx === 4 ? bytes[src + 3] : 255;
          src += bytesPerPx;
          for (let k = 0; k < count && px < total; k++) writePx(px++, b, g, r, a);
        } else {
          for (let k = 0; k < count && px < total && src + bytesPerPx <= bytes.length; k++) {
            const b = bytes[src], g = bytes[src + 1], r = bytes[src + 2];
            const a = bytesPerPx === 4 ? bytes[src + 3] : 255;
            src += bytesPerPx;
            writePx(px++, b, g, r, a);
          }
        }
      }
    }

    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    const ctx = c.getContext("2d");
    ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    return blob ? URL.createObjectURL(blob) : c.toDataURL("image/png");
  }

  async function bytesToTextureUrl(bytes, filename) {
    const ext = baseName(filename).split(".").pop().toLowerCase();
    if (ext === "tga") {
      return await decodeTgaToBlobUrl(bytes);
    }
    const blob = new Blob([bytes], { type: guessImageMime(filename) });
    return URL.createObjectURL(blob);
  }

  // ─────────────────── Fast Welded Cloth-Island Splitter ───────────────────
  function buildIslandsAndPack(modelInfo, vertexData, rawIndices, materialSpecs, texturesMeta) {
    const vCount = vertexData.length / 8;

    // 1. Model bbox & position welding map
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const posIdMap = new Map();
    const v2p = new Int32Array(vCount);
    let uniquePos = 0;

    for (let i = 0; i < vCount; i++) {
      const o = i * 8;
      const x = vertexData[o], y = vertexData[o + 1], z = vertexData[o + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;

      const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
      let cid = posIdMap.get(key);
      if (cid === undefined) {
        cid = uniquePos++;
        posIdMap.set(key, cid);
      }
      v2p[i] = cid;
    }

    if (!Number.isFinite(minX)) {
      minX = minY = minZ = -1;
      maxX = maxY = maxZ = 1;
    }

    const modelCx = (minX + maxX) * 0.5;
    const modelCy = (minY + maxY) * 0.5;
    const modelCz = (minZ + maxZ) * 0.5;

    // Reusable adjacency head array indexed by canonical welded position ID
    const head = new Int32Array(uniquePos);
    head.fill(-1);

    const packedIndices = new Uint32Array(rawIndices.length);
    let writeIdx = 0;

    const materials = [];
    const islands = [];

    for (let mi = 0; mi < materialSpecs.length; mi++) {
      const spec = materialSpecs[mi];
      const tris = Math.floor(spec.indexCount / 3);
      const startOff = spec.indexStart;

      // Build CSR-like linked list of triangles per welded position for this material only
      const edgeTri = new Int32Array(tris * 3);
      const edgeNext = new Int32Array(tris * 3);
      const touchedPos = [];
      let ePtr = 0;

      for (let t = 0; t < tris; t++) {
        const base = startOff + t * 3;
        const p0 = v2p[rawIndices[base]];
        const p1 = v2p[rawIndices[base + 1]];
        const p2 = v2p[rawIndices[base + 2]];
        const ps = [p0, p1, p2];
        for (let k = 0; k < 3; k++) {
          const pv = ps[k];
          if (head[pv] === -1) touchedPos.push(pv);
          edgeTri[ePtr] = t;
          edgeNext[ePtr] = head[pv];
          head[pv] = ePtr++;
        }
      }

      const visited = new Uint8Array(tris);
      const queue = new Int32Array(tris);
      const comps = [];

      for (let t = 0; t < tris; t++) {
        if (visited[t]) continue;
        let qh = 0, qt = 0;
        queue[qt++] = t;
        visited[t] = 1;

        while (qh < qt) {
          const u = queue[qh++];
          const base = startOff + u * 3;
          for (let k = 0; k < 3; k++) {
            const pv = v2p[rawIndices[base + k]];
            for (let e = head[pv]; e !== -1; e = edgeNext[e]) {
              const nb = edgeTri[e];
              if (!visited[nb]) {
                visited[nb] = 1;
                queue[qt++] = nb;
              }
            }
          }
        }
        comps.push(queue.slice(0, qt));
      }

      // Reset touched head entries in O(touched)
      for (let i = 0; i < touchedPos.length; i++) head[touchedPos[i]] = -1;

      comps.sort((a, b) => b.length - a.length);
      const matIslandIds = [];

      for (let localIdx = 0; localIdx < comps.length; localIdx++) {
        const comp = comps[localIdx];
        const islandId = islands.length;
        const idxStart = writeIdx;

        let ix0 = Infinity, iy0 = Infinity, iz0 = Infinity;
        let ix1 = -Infinity, iy1 = -Infinity, iz1 = -Infinity;
        let sx = 0, sy = 0, sz = 0, sc = 0;

        for (let ci = 0; ci < comp.length; ci++) {
          const base = startOff + comp[ci] * 3;
          const a = rawIndices[base];
          const b = rawIndices[base + 1];
          const c = rawIndices[base + 2];
          packedIndices[writeIdx++] = a;
          packedIndices[writeIdx++] = b;
          packedIndices[writeIdx++] = c;

          const vs = [a, b, c];
          for (let k = 0; k < 3; k++) {
            const vo = vs[k] * 8;
            const vx = vertexData[vo], vy = vertexData[vo + 1], vz = vertexData[vo + 2];
            sx += vx; sy += vy; sz += vz; sc++;
            if (vx < ix0) ix0 = vx; if (vx > ix1) ix1 = vx;
            if (vy < iy0) iy0 = vy; if (vy > iy1) iy1 = vy;
            if (vz < iz0) iz0 = vz; if (vz > iz1) iz1 = vz;
          }
        }

        const icx = sc ? sx / sc : modelCx;
        const icy = sc ? sy / sc : modelCy;
        const icz = sc ? sz / sc : modelCz;

        let dx = icx - modelCx;
        let dz = icz - modelCz;
        let dy = (icy - modelCy) * 0.2;
        let len = Math.hypot(dx, dy, dz);
        if (len < 0.05) {
          const angle = (islandId * 2.3999632) % (Math.PI * 2);
          dx = Math.cos(angle);
          dy = 0.15;
          dz = Math.sin(angle);
          len = Math.hypot(dx, dy, dz);
        }

        islands.push({
          id: islandId,
          matIndex: mi,
          localIndex: localIdx,
          name: `${spec.label} #${localIdx + 1}`,
          triCount: comp.length,
          indexOffset: idxStart,
          indexCount: comp.length * 3,
          center: [icx, icy, icz],
          bboxMin: [ix0, iy0, iz0],
          bboxMax: [ix1, iy1, iz1],
          explodeDir: [dx / len, dy / len, dz / len],
        });
        matIslandIds.push(islandId);
      }

      materials.push({
        index: mi,
        nameJp: spec.nameJp,
        nameEn: spec.nameEn,
        label: spec.label,
        category: spec.category,
        diffuse: spec.diffuse,
        alpha: spec.alpha,
        doubleSided: spec.doubleSided,
        texIndex: spec.texIndex,
        triCount: tris,
        islandCount: matIslandIds.length,
        islandIds: matIslandIds,
      });
    }

    const meta = {
      modelName: modelInfo.modelName || "未命名模型",
      format: modelInfo.format || "3D",
      vertexCount: vCount,
      indexCount: writeIdx,
      triCount: Math.floor(writeIdx / 3),
      bboxMin: [minX, minY, minZ],
      bboxMax: [maxX, maxY, maxZ],
      center: [modelCx, modelCy, modelCz],
      textures: texturesMeta,
      materials,
      islands,
    };

    return { meta, vertexData, indexData: packedIndices.subarray(0, writeIdx) };
  }

  // ─────────────────── Texture File Lookup Map ───────────────────
  function buildFileLookup(filesList) {
    const byNorm = new Map();
    const byBase = new Map();

    const register = (name, entry) => {
      const n = normPath(name);
      if (n && !byNorm.has(n)) byNorm.set(n, entry);
      const b = baseName(n);
      if (b && !byBase.has(b)) byBase.set(b, entry);
    };

    for (const f of filesList) {
      register(f.name, f);
      if (f.altNames) {
        for (const alt of f.altNames) register(alt, f);
      }
    }

    return {
      find(texPath, modelDirPrefix) {
        const clean = normPath(texPath);
        if (!clean) return null;
        if (modelDirPrefix) {
          const joined = normPath(modelDirPrefix + "/" + clean);
          if (byNorm.has(joined)) return byNorm.get(joined);
        }
        if (byNorm.has(clean)) return byNorm.get(clean);
        const b = baseName(clean);
        if (byBase.has(b)) return byBase.get(b);
        // Suffix match fallback for nested folders inside ZIP
        for (const [k, v] of byNorm.entries()) {
          if (k.endsWith("/" + clean) || k.endsWith("/" + b)) return v;
        }
        return null;
      },
    };
  }

  // ─────────────────── PMX 2.0 / 2.1 Parser ───────────────────
  async function parsePmx(pmxEntry, allFiles, onProgress) {
    const data = pmxEntry.data;
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let off = 0;

    const magic = String.fromCharCode(data[0], data[1], data[2], data[3]);
    off += 4;
    if (magic !== "PMX ") throw new Error("无效的 PMX 文件头");

    const ver = dv.getFloat32(off, true); off += 4;
    const gCount = data[off++];
    const encCode = data[off];
    const addUv = data[off + 1];
    const vSz = data[off + 2];
    const tSz = data[off + 3];
    const bSz = data[off + 5];
    off += gCount;

    const strDecoder = new TextDecoder(encCode === 0 ? "utf-16le" : "utf-8");

    function readStr() {
      const n = dv.getInt32(off, true); off += 4;
      if (n <= 0) return "";
      const s = strDecoder.decode(data.subarray(off, off + n));
      off += n;
      return s;
    }

    function readIdx(sz, unsigned = false) {
      let val;
      if (sz === 1) val = unsigned ? data[off] : dv.getInt8(off);
      else if (sz === 2) val = unsigned ? dv.getUint16(off, true) : dv.getInt16(off, true);
      else val = dv.getInt32(off, true);
      off += sz;
      return val;
    }

    const nameJp = readStr();
    const nameEn = readStr();
    readStr(); // commentJp
    readStr(); // commentEn

    const vCount = dv.getInt32(off, true); off += 4;
    if (onProgress) onProgress(`解析 PMX 顶点 (${vCount.toLocaleString()})...`);

    const vertexData = new Float32Array(vCount * 8);
    const weightSkip = [bSz, bSz * 2 + 4, bSz * 4 + 16, bSz * 2 + 40, bSz * 4 + 16];

    for (let i = 0; i < vCount; i++) {
      const vo = i * 8;
      vertexData[vo]     = dv.getFloat32(off, true);
      vertexData[vo + 1] = dv.getFloat32(off + 4, true);
      vertexData[vo + 2] = -dv.getFloat32(off + 8, true);  // Z flip: LH -> RH
      vertexData[vo + 3] = dv.getFloat32(off + 12, true);
      vertexData[vo + 4] = dv.getFloat32(off + 16, true);
      vertexData[vo + 5] = -dv.getFloat32(off + 20, true); // NZ flip
      vertexData[vo + 6] = dv.getFloat32(off + 24, true);
      vertexData[vo + 7] = dv.getFloat32(off + 28, true);
      off += 32 + addUv * 16;
      const wt = data[off++];
      off += (weightSkip[wt] || 0) + 4; // skip bone weights + edge scale
    }

    const iCount = dv.getInt32(off, true); off += 4;
    const rawIndices = new Uint32Array(iCount);
    for (let i = 0; i < iCount; i += 3) {
      const a = readIdx(vSz, true);
      const b = readIdx(vSz, true);
      const c = readIdx(vSz, true);
      // Flip winding (a, b, c) -> (a, c, b) to match Z flip
      rawIndices[i] = a;
      rawIndices[i + 1] = c;
      rawIndices[i + 2] = b;
    }

    const tCount = dv.getInt32(off, true); off += 4;
    const lookup = buildFileLookup(allFiles);
    const normModel = normPath(pmxEntry.name);
    const slashIdx = normModel.lastIndexOf("/");
    const modelDir = slashIdx >= 0 ? normModel.slice(0, slashIdx) : "";

    const texturesMeta = [];
    for (let i = 0; i < tCount; i++) {
      const rawPath = readStr();
      const fname = baseName(rawPath) || `texture_${i}`;
      const matched = lookup.find(rawPath, modelDir);
      let url = null;
      if (matched) {
        if (onProgress) onProgress(`读取贴图 (${i + 1}/${tCount}): ${fname}`);
        url = await bytesToTextureUrl(matched.data, matched.name);
      }
      texturesMeta.push({ index: i, filename: fname, path: rawPath, url, isBlobUrl: !!url });
    }

    const mCount = dv.getInt32(off, true); off += 4;
    const materialSpecs = [];
    let idxCursor = 0;

    for (let mi = 0; mi < mCount; mi++) {
      const mjp = readStr();
      const men = readStr();
      const dr = dv.getFloat32(off, true);
      const dg = dv.getFloat32(off + 4, true);
      const db = dv.getFloat32(off + 8, true);
      const da = dv.getFloat32(off + 12, true);
      off += 16 + 12 + 4 + 12; // diffuse + spec + specPow + ambient
      const drawFlag = data[off++];
      off += 16 + 4; // edge color + edge size
      const texIdx = readIdx(tSz, false);
      readIdx(tSz, false); // sphereIdx
      off += 1; // sphereMode
      const toonFlag = data[off++];
      if (toonFlag === 0) readIdx(tSz, false);
      else off += 1;
      readStr(); // memo
      const fc = dv.getInt32(off, true); off += 4;

      const [label, category] = classifyMaterial(mjp, men);
      materialSpecs.push({
        nameJp: mjp || men || `Material_${mi}`,
        nameEn: men || mjp || `Material_${mi}`,
        label,
        category,
        diffuse: [dr, dg, db, da],
        alpha: da,
        doubleSided: !!(drawFlag & 1),
        texIndex: texIdx >= 0 && texIdx < texturesMeta.length ? texIdx : -1,
        indexStart: idxCursor,
        indexCount: fc,
      });
      idxCursor += fc;
    }

    if (onProgress) onProgress("正在按网格连通性自动拆分独立布片...");
    return buildIslandsAndPack(
      { modelName: nameJp || nameEn || baseName(pmxEntry.name).replace(/\.pmx$/i, ""), format: `PMX ${ver.toFixed(1)}` },
      vertexData,
      rawIndices,
      materialSpecs,
      texturesMeta
    );
  }

  // ─────────────────── GLB (glTF 2.0 Binary) Parser ───────────────────
  function composeNodeMatrix(node) {
    if (node.matrix && node.matrix.length === 16) {
      return new Float32Array(node.matrix);
    }
    const t = node.translation || [0, 0, 0];
    const r = node.rotation || [0, 0, 0, 1];
    const s = node.scale || [1, 1, 1];
    const x = r[0], y = r[1], z = r[2], w = r[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    const sx = s[0], sy = s[1], sz = s[2];
    const m = new Float32Array(16);
    m[0] = (1 - (yy + zz)) * sx;
    m[1] = (xy + wz) * sx;
    m[2] = (xz - wy) * sx;
    m[3] = 0;
    m[4] = (xy - wz) * sy;
    m[5] = (1 - (xx + zz)) * sy;
    m[6] = (yz + wx) * sy;
    m[7] = 0;
    m[8] = (xz + wy) * sz;
    m[9] = (yz - wx) * sz;
    m[10] = (1 - (xx + yy)) * sz;
    m[11] = 0;
    m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
    return m;
  }

  function mulMat4(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      out[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  function readGltfAccessor(gltf, binBytes, accIndex) {
    const acc = gltf.accessors[accIndex];
    const bv = gltf.bufferViews[acc.bufferView];
    const numComp = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type] || 1;
    const compSize = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[acc.componentType] || 4;
    const stride = bv.byteStride || numComp * compSize;
    const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const dv = new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength);
    const out = acc.componentType === 5126 ? new Float32Array(acc.count * numComp) : new Uint32Array(acc.count * numComp);

    for (let i = 0; i < acc.count; i++) {
      const row = base + i * stride;
      for (let k = 0; k < numComp; k++) {
        const p = row + k * compSize;
        let v = 0;
        if (acc.componentType === 5126) v = dv.getFloat32(p, true);
        else if (acc.componentType === 5125) v = dv.getUint32(p, true);
        else if (acc.componentType === 5123) v = dv.getUint16(p, true);
        else if (acc.componentType === 5121) v = dv.getUint8(p);
        else if (acc.componentType === 5122) v = dv.getInt16(p, true);
        else if (acc.componentType === 5120) v = dv.getInt8(p);
        out[i * numComp + k] = v;
      }
    }
    return out;
  }

  async function parseGlb(glbEntry, onProgress) {
    const bytes = glbEntry.data;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("不是有效的 GLB 文件");
    if (onProgress) onProgress("解析 GLB 场景结构与贴图...");

    let off = 12;
    let gltf = null;
    let binBytes = null;
    while (off + 8 <= bytes.length) {
      const chunkLen = dv.getUint32(off, true);
      const chunkType = dv.getUint32(off + 4, true);
      off += 8;
      if (chunkType === 0x4e4f534a) {
        gltf = JSON.parse(new TextDecoder("utf-8").decode(bytes.subarray(off, off + chunkLen)));
      } else if (chunkType === 0x004e4942) {
        binBytes = bytes.subarray(off, off + chunkLen);
      }
      off += chunkLen;
    }
    if (!gltf || !binBytes) throw new Error("GLB 缺少 JSON 或二进制数据块");

    // Extract embedded textures
    const imageUrls = [];
    const texturesMeta = [];
    const gltfImages = gltf.images || [];
    for (let i = 0; i < gltfImages.length; i++) {
      const im = gltfImages[i];
      let url = null;
      let fname = im.name || `image_${i}`;
      if (im.bufferView !== undefined) {
        const bv = gltf.bufferViews[im.bufferView];
        const slice = binBytes.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
        const mime = im.mimeType || "image/png";
        const ext = mime.includes("jpeg") ? ".jpg" : mime.includes("webp") ? ".webp" : ".png";
        if (!fname.includes(".")) fname += ext;
        url = URL.createObjectURL(new Blob([slice], { type: mime }));
      }
      imageUrls.push({ url, fname });
    }

    const gltfTextures = gltf.textures || [];
    for (let i = 0; i < gltfTextures.length; i++) {
      const srcIdx = gltfTextures[i].source;
      const imInfo = srcIdx !== undefined ? imageUrls[srcIdx] : null;
      texturesMeta.push({
        index: i,
        filename: imInfo ? imInfo.fname : `texture_${i}.png`,
        path: imInfo ? imInfo.fname : "",
        url: imInfo ? imInfo.url : null,
        isBlobUrl: !!(imInfo && imInfo.url),
      });
    }

    // Traverse nodes to collect mesh instances with world matrices
    const ident = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    const meshDraws = []; // { meshIdx, matrix }
    const nodes = gltf.nodes || [];
    const scene = gltf.scenes && gltf.scenes[gltf.scene || 0];
    const roots = scene && scene.nodes ? scene.nodes : nodes.map((_, i) => i);

    const visit = (nodeIdx, parentMat) => {
      const node = nodes[nodeIdx];
      if (!node) return;
      const world = mulMat4(parentMat, composeNodeMatrix(node));
      if (node.mesh !== undefined) meshDraws.push({ meshIdx: node.mesh, matrix: world });
      if (node.children) {
        for (const ch of node.children) visit(ch, world);
      }
    };
    for (const r of roots) visit(r, ident);

    // Group primitives by material index
    const matCount = Math.max(1, (gltf.materials || []).length);
    const matBuckets = Array.from({ length: matCount }, () => []);
    let totalVerts = 0;
    let totalIndices = 0;

    for (const draw of meshDraws) {
      const mesh = gltf.meshes[draw.meshIdx];
      if (!mesh) continue;
      for (const prim of mesh.primitives || []) {
        if (prim.mode !== undefined && prim.mode !== 4) continue; // TRIANGLES only
        if (!prim.attributes || prim.attributes.POSITION === undefined) continue;
        const pos = readGltfAccessor(gltf, binBytes, prim.attributes.POSITION);
        const nrm = prim.attributes.NORMAL !== undefined ? readGltfAccessor(gltf, binBytes, prim.attributes.NORMAL) : null;
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? readGltfAccessor(gltf, binBytes, prim.attributes.TEXCOORD_0) : null;
        const vc = pos.length / 3;
        let idx;
        if (prim.indices !== undefined) {
          idx = readGltfAccessor(gltf, binBytes, prim.indices);
        } else {
          idx = new Uint32Array(vc);
          for (let i = 0; i < vc; i++) idx[i] = i;
        }
        const mi = prim.material !== undefined ? prim.material : 0;
        matBuckets[mi].push({ pos, nrm, uv, idx, vc, matrix: draw.matrix });
        totalVerts += vc;
        totalIndices += idx.length;
      }
    }

    const vertexData = new Float32Array(totalVerts * 8);
    const rawIndices = new Uint32Array(totalIndices);
    const materialSpecs = [];
    let vCursor = 0;
    let iCursor = 0;

    for (let mi = 0; mi < matBuckets.length; mi++) {
      const prims = matBuckets[mi];
      if (prims.length === 0) continue;
      const gmat = (gltf.materials && gltf.materials[mi]) || {};
      const pbr = gmat.pbrMetallicRoughness || {};
      const baseColor = pbr.baseColorFactor || [1, 1, 1, 1];
      const texIndex = pbr.baseColorTexture !== undefined ? pbr.baseColorTexture.index : -1;
      const matStart = iCursor;

      for (const p of prims) {
        const m = p.matrix;
        const vBase = vCursor;
        for (let i = 0; i < p.vc; i++) {
          const px = p.pos[i * 3], py = p.pos[i * 3 + 1], pz = p.pos[i * 3 + 2];
          const wx = m[0] * px + m[4] * py + m[8]  * pz + m[12];
          const wy = m[1] * px + m[5] * py + m[9]  * pz + m[13];
          const wz = m[2] * px + m[6] * py + m[10] * pz + m[14];
          let nx = 0, ny = 1, nz = 0;
          if (p.nrm) {
            const rnx = p.nrm[i * 3], rny = p.nrm[i * 3 + 1], rnz = p.nrm[i * 3 + 2];
            nx = m[0] * rnx + m[4] * rny + m[8]  * rnz;
            ny = m[1] * rnx + m[5] * rny + m[9]  * rnz;
            nz = m[2] * rnx + m[6] * rny + m[10] * rnz;
            const nl = Math.hypot(nx, ny, nz) || 1;
            nx /= nl; ny /= nl; nz /= nl;
          }
          const vo = (vBase + i) * 8;
          vertexData[vo] = wx; vertexData[vo + 1] = wy; vertexData[vo + 2] = wz;
          vertexData[vo + 3] = nx; vertexData[vo + 4] = ny; vertexData[vo + 5] = nz;
          vertexData[vo + 6] = p.uv ? p.uv[i * 2] : 0;
          vertexData[vo + 7] = p.uv ? p.uv[i * 2 + 1] : 0;
        }
        // Compute flat normals if missing
        if (!p.nrm) {
          for (let t = 0; t + 2 < p.idx.length; t += 3) {
            const a = (vBase + p.idx[t]) * 8;
            const b = (vBase + p.idx[t + 1]) * 8;
            const c = (vBase + p.idx[t + 2]) * 8;
            const ux = vertexData[b] - vertexData[a], uy = vertexData[b + 1] - vertexData[a + 1], uz = vertexData[b + 2] - vertexData[a + 2];
            const vx = vertexData[c] - vertexData[a], vy = vertexData[c + 1] - vertexData[a + 1], vz = vertexData[c + 2] - vertexData[a + 2];
            let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            const nl = Math.hypot(nx, ny, nz) || 1;
            nx /= nl; ny /= nl; nz /= nl;
            vertexData[a + 3] = vertexData[b + 3] = vertexData[c + 3] = nx;
            vertexData[a + 4] = vertexData[b + 4] = vertexData[c + 4] = ny;
            vertexData[a + 5] = vertexData[b + 5] = vertexData[c + 5] = nz;
          }
        }
        for (let t = 0; t < p.idx.length; t++) rawIndices[iCursor++] = vBase + p.idx[t];
        vCursor += p.vc;
      }

      const mName = gmat.name || `Material_${mi + 1}`;
      const [label, category] = classifyMaterial(mName, mName);
      const alpha = gmat.alphaMode === "BLEND" ? Math.min(baseColor[3], 0.85) : baseColor[3];
      materialSpecs.push({
        nameJp: mName,
        nameEn: mName,
        label,
        category,
        diffuse: [baseColor[0], baseColor[1], baseColor[2], alpha],
        alpha,
        doubleSided: gmat.doubleSided !== undefined ? !!gmat.doubleSided : true,
        texIndex,
        indexStart: matStart,
        indexCount: iCursor - matStart,
      });
    }

    if (onProgress) onProgress("正在拆分独立布片...");
    return buildIslandsAndPack(
      { modelName: baseName(glbEntry.name).replace(/\.glb$/i, ""), format: "GLB 2.0" },
      vertexData,
      rawIndices.subarray(0, iCursor),
      materialSpecs,
      texturesMeta
    );
  }

  // ─────────────────── OBJ (+ optional MTL) Parser ───────────────────
  async function parseObj(objEntry, allFiles, onProgress) {
    if (onProgress) onProgress("解析 OBJ 网格与材质...");
    const text = new TextDecoder("utf-8").decode(objEntry.data);
    const lookup = buildFileLookup(allFiles);
    const normModel = normPath(objEntry.name);
    const slashIdx = normModel.lastIndexOf("/");
    const modelDir = slashIdx >= 0 ? normModel.slice(0, slashIdx) : "";

    // Optional MTL parsing
    const mtlDefs = new Map();
    const texturesMeta = [];
    const texPathToIdx = new Map();

    const mtlEntries = allFiles.filter((f) => /\.mtl$/i.test(f.name));
    for (const mf of mtlEntries) {
      const mText = new TextDecoder("utf-8").decode(mf.data);
      let cur = null;
      for (const rawLine of mText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const parts = line.split(/\s+/);
        const kw = parts[0].toLowerCase();
        if (kw === "newmtl") {
          const name = line.slice(parts[0].length).trim();
          cur = { name, kd: [1, 1, 1], alpha: 1, texIndex: -1 };
          mtlDefs.set(name, cur);
        } else if (cur && kw === "kd" && parts.length >= 4) {
          cur.kd = [parseFloat(parts[1]) || 1, parseFloat(parts[2]) || 1, parseFloat(parts[3]) || 1];
        } else if (cur && kw === "d" && parts.length >= 2) {
          cur.alpha = parseFloat(parts[1]);
        } else if (cur && kw === "map_kd") {
          const tPath = line.slice(parts[0].length).trim();
          const key = normPath(tPath);
          if (texPathToIdx.has(key)) {
            cur.texIndex = texPathToIdx.get(key);
          } else {
            const matched = lookup.find(tPath, modelDir);
            let url = null;
            if (matched) url = await bytesToTextureUrl(matched.data, matched.name);
            const idx = texturesMeta.length;
            texturesMeta.push({ index: idx, filename: baseName(tPath), path: tPath, url, isBlobUrl: !!url });
            texPathToIdx.set(key, idx);
            cur.texIndex = idx;
          }
        }
      }
    }

    const pos = [], nrm = [], uv = [];
    const groups = new Map(); // matName -> array of [vIdx, vtIdx, vnIdx] triples
    let curMat = "default";

    const getGroup = (name) => {
      let arr = groups.get(name);
      if (!arr) { arr = []; groups.set(name, arr); }
      return arr;
    };

    const resolveIdx = (str, len) => {
      if (!str) return -1;
      const n = parseInt(str, 10);
      if (isNaN(n)) return -1;
      return n > 0 ? n - 1 : len + n;
    };

    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const parts = line.split(/\s+/);
      const kw = parts[0];
      if (kw === "v" && parts.length >= 4) {
        pos.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
      } else if (kw === "vn" && parts.length >= 4) {
        nrm.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
      } else if (kw === "vt" && parts.length >= 3) {
        uv.push(parseFloat(parts[1]), 1.0 - parseFloat(parts[2])); // Flip V for OBJ
      } else if (kw === "usemtl") {
        curMat = line.slice(6).trim() || "default";
      } else if (kw === "f" && parts.length >= 4) {
        const verts = [];
        for (let i = 1; i < parts.length; i++) {
          const seg = parts[i].split("/");
          verts.push([
            resolveIdx(seg[0], pos.length / 3),
            resolveIdx(seg[1], uv.length / 2),
            resolveIdx(seg[2], nrm.length / 3),
          ]);
        }
        const g = getGroup(curMat);
        for (let i = 1; i + 1 < verts.length; i++) {
          g.push(verts[0], verts[i], verts[i + 1]);
        }
      }
    }

    const vertOut = [];
    const idxOut = [];
    const vertCache = new Map();
    const materialSpecs = [];

    for (const [mName, triVerts] of groups.entries()) {
      if (triVerts.length === 0) continue;
      const matStart = idxOut.length;
      for (let i = 0; i < triVerts.length; i += 3) {
        const tri = [triVerts[i], triVerts[i + 1], triVerts[i + 2]];
        // Compute fallback face normal if vn missing
        let fnx = 0, fny = 1, fnz = 0;
        if (tri[0][2] < 0 || tri[1][2] < 0 || tri[2][2] < 0) {
          const p0 = tri[0][0] * 3, p1 = tri[1][0] * 3, p2 = tri[2][0] * 3;
          const ux = pos[p1] - pos[p0], uy = pos[p1 + 1] - pos[p0 + 1], uz = pos[p1 + 2] - pos[p0 + 2];
          const vx = pos[p2] - pos[p0], vy = pos[p2 + 1] - pos[p0 + 1], vz = pos[p2 + 2] - pos[p0 + 2];
          fnx = uy * vz - uz * vy; fny = uz * vx - ux * vz; fnz = ux * vy - uy * vx;
          const nl = Math.hypot(fnx, fny, fnz) || 1;
          fnx /= nl; fny /= nl; fnz /= nl;
        }
        for (let k = 0; k < 3; k++) {
          const [vi, ti, ni] = tri[k];
          const key = ni >= 0 ? `${vi}/${ti}/${ni}` : `${vi}/${ti}/${fnx.toFixed(2)},${fny.toFixed(2)},${fnz.toFixed(2)}`;
          let outI = vertCache.get(key);
          if (outI === undefined) {
            outI = vertOut.length / 8;
            vertCache.set(key, outI);
            vertOut.push(
              pos[vi * 3] || 0, pos[vi * 3 + 1] || 0, pos[vi * 3 + 2] || 0,
              ni >= 0 ? nrm[ni * 3] : fnx, ni >= 0 ? nrm[ni * 3 + 1] : fny, ni >= 0 ? nrm[ni * 3 + 2] : fnz,
              ti >= 0 ? uv[ti * 2] : 0, ti >= 0 ? uv[ti * 2 + 1] : 0
            );
          }
          idxOut.push(outI);
        }
      }

      const mtl = mtlDefs.get(mName);
      const [label, category] = classifyMaterial(mName, mName);
      const kd = mtl ? mtl.kd : [0.92, 0.92, 0.94];
      const alpha = mtl ? mtl.alpha : 1;
      materialSpecs.push({
        nameJp: mName,
        nameEn: mName,
        label,
        category,
        diffuse: [kd[0], kd[1], kd[2], alpha],
        alpha,
        doubleSided: true,
        texIndex: mtl ? mtl.texIndex : -1,
        indexStart: matStart,
        indexCount: idxOut.length - matStart,
      });
    }

    if (onProgress) onProgress("正在拆分独立布片...");
    return buildIslandsAndPack(
      { modelName: baseName(objEntry.name).replace(/\.obj$/i, ""), format: "OBJ" },
      new Float32Array(vertOut),
      new Uint32Array(idxOut),
      materialSpecs,
      texturesMeta
    );
  }

  // ─────────────────── Procedural Layered-Dress Demo ───────────────────
  async function makeCanvasTex(drawFn, filename) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext("2d");
    drawFn(ctx, 512, 512);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    return { filename, url: blob ? URL.createObjectURL(blob) : c.toDataURL("image/png"), isBlobUrl: !!blob };
  }

  async function buildDemoModel() {
    const verts = [];
    const indices = [];
    const matSpecs = [];

    const pushVert = (x, y, z, nx, ny, nz, u, v) => {
      const idx = verts.length / 8;
      const nl = Math.hypot(nx, ny, nz) || 1;
      verts.push(x, y, z, nx / nl, ny / nl, nz / nl, u, v);
      return idx;
    };

    const addLathe = (pts, segs, offsetX = 0, offsetY = 0, offsetZ = 0, rippleAmp = 0, rippleFreq = 0) => {
      const base = verts.length / 8;
      const rows = pts.length;
      for (let r = 0; r < rows; r++) {
        const [rad0, y0] = pts[r];
        const v = r / (rows - 1);
        const dyPrev = r > 0 ? pts[r][1] - pts[r - 1][1] : pts[1][1] - pts[0][1];
        const drPrev = r > 0 ? pts[r][0] - pts[r - 1][0] : pts[1][0] - pts[0][0];
        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const a = u * Math.PI * 2;
          const rad = Math.max(0.001, rad0 + rippleAmp * v * Math.sin(a * rippleFreq));
          const ca = Math.cos(a), sa = Math.sin(a);
          const x = offsetX + rad * sa;
          const y = offsetY + y0;
          const z = offsetZ + rad * ca;
          pushVert(x, y, z, sa * Math.abs(dyPrev) + 0.001, -drPrev * 0.6, ca * Math.abs(dyPrev), u, v);
        }
      }
      const stride = segs + 1;
      for (let r = 0; r < rows - 1; r++) {
        for (let s = 0; s < segs; s++) {
          const a = base + r * stride + s;
          const b = a + 1;
          const c = a + stride;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    };

    const addSphere = (cx, cy, cz, rx, ry, rz, segs = 22, rings = 14) => {
      const base = verts.length / 8;
      for (let r = 0; r <= rings; r++) {
        const v = r / rings;
        const phi = v * Math.PI;
        const sp = Math.sin(phi), cp = Math.cos(phi);
        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const th = u * Math.PI * 2;
          const st = Math.sin(th), ct = Math.cos(th);
          pushVert(cx + rx * sp * st, cy + ry * cp, cz + rz * sp * ct, sp * st / rx, cp / ry, sp * ct / rz, u, v);
        }
      }
      const stride = segs + 1;
      for (let r = 0; r < rings; r++) {
        for (let s = 0; s < segs; s++) {
          const a = base + r * stride + s;
          const b = a + 1;
          const c = a + stride;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    };

    // Procedural textures for rich color inspection
    const texOuter = await makeCanvasTex((ctx, w, h) => {
      ctx.fillStyle = "#2b4b84";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "rgba(173, 210, 255, 0.25)";
      for (let x = 0; x < w; x += 32) ctx.fillRect(x, 0, 14, h);
      for (let y = 0; y < h; y += 32) ctx.fillRect(0, y, w, 14);
      // Gold trim & scalloped lace cutout hem at bottom
      ctx.fillStyle = "#e6c373";
      ctx.fillRect(0, h - 82, w, 14);
      ctx.fillStyle = "#f4f6fb";
      ctx.fillRect(0, h - 68, w, 34);
      ctx.clearRect(0, h - 34, w, 34);
      ctx.fillStyle = "#f4f6fb";
      for (let x = 16; x < w; x += 32) {
        ctx.beginPath();
        ctx.arc(x, h - 34, 15, 0, Math.PI);
        ctx.fill();
      }
    }, "Demo_OuterSkirt_BluePlaid.png");

    const texPetticoat = await makeCanvasTex((ctx, w, h) => {
      ctx.fillStyle = "#fbf6ec";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#e7d9bf";
      ctx.lineWidth = 4;
      for (let y = 24; y < h; y += 36) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 16) ctx.lineTo(x, y + (x % 32 === 0 ? 6 : -6));
        ctx.stroke();
      }
      ctx.fillStyle = "#f2d8de";
      ctx.fillRect(0, h - 42, w, 26);
    }, "Demo_InnerPetticoat_Cream.png");

    const texBodice = await makeCanvasTex((ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#1e325c");
      g.addColorStop(1, "#2f4e8c");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#f5f7fc";
      ctx.fillRect(0, 0, w, 58);
      ctx.fillStyle = "#e8c472";
      for (let y = 96; y < h - 60; y += 64) {
        ctx.beginPath();
        ctx.arc(w * 0.5, y, 12, 0, Math.PI * 2);
        ctx.fill();
      }
    }, "Demo_Bodice_NavyGold.png");

    const texRibbon = await makeCanvasTex((ctx, w, h) => {
      ctx.fillStyle = "#d95b7a";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#f5c7d3";
      ctx.fillRect(0, 44, w, 18);
      ctx.fillRect(0, h - 62, w, 18);
    }, "Demo_Ribbon_Rose.png");

    const texSkin = await makeCanvasTex((ctx, w, h) => {
      ctx.fillStyle = "#f5dfd0";
      ctx.fillRect(0, 0, w, h);
    }, "Demo_Mannequin.png");

    const texturesMeta = [texOuter, texPetticoat, texBodice, texRibbon, texSkin].map((t, i) => ({
      index: i, filename: t.filename, path: t.filename, url: t.url, isBlobUrl: t.isBlobUrl,
    }));

    const addPart = (label, category, texIndex, doubleSided, fn) => {
      const start = indices.length;
      fn();
      matSpecs.push({
        nameJp: label, nameEn: label, label, category,
        diffuse: [1, 1, 1, 1], alpha: 1, doubleSided, texIndex,
        indexStart: start, indexCount: indices.length - start,
      });
    };

    // 1. Outer pleated overskirt (2 halves / front-back split or full layered skirt)
    addPart("外层蓝格蓬蓬裙", "cloth", 0, true, () => {
      addLathe([[1.48, 11.2], [2.2, 9.8], [3.5, 7.6], [4.7, 5.2], [5.4, 3.3]], 40, 0, 0, 0, 0.32, 10);
    });

    // 2. Inner cream petticoat (hidden inside outer skirt!)
    addPart("内层奶油衬裙", "cloth", 1, true, () => {
      addLathe([[1.35, 11.0], [1.9, 9.6], [2.9, 7.4], [3.8, 5.0], [4.45, 2.7]], 36, 0, 0, 0, 0.22, 14);
    });

    // 3. Fitted bodice + collar capelet (2 islands in same material!)
    addPart("深蓝上衣与披肩领", "cloth", 2, true, () => {
      addLathe([[1.45, 11.1], [1.35, 12.4], [1.75, 14.0], [1.55, 15.6], [0.92, 16.3]], 32);
      // Separate capelet island
      addLathe([[1.02, 16.35], [2.25, 15.6], [2.85, 14.2]], 32, 0, 0, 0, 0.14, 8);
    });

    // 4. Left & right puff sleeves (2 islands!)
    addPart("左右泡泡袖", "cloth", 1, true, () => {
      addSphere(-2.35, 14.7, 0, 0.95, 1.15, 0.95, 20, 14);
      addSphere(2.35, 14.7, 0, 0.95, 1.15, 0.95, 20, 14);
    });

    // 5. Waist sash + bow loops + tails (5 separate islands!)
    addPart("玫红腰带与蝴蝶结", "cloth", 3, true, () => {
      addLathe([[1.55, 11.05], [1.58, 11.5], [1.55, 11.95]], 32);
      addSphere(-0.68, 11.5, -1.9, 0.72, 0.44, 0.34, 16, 10);
      addSphere(0.68, 11.5, -1.9, 0.72, 0.44, 0.34, 16, 10);
      addSphere(-0.42, 9.7, -2.05, 0.28, 1.45, 0.16, 12, 10);
      addSphere(0.42, 9.7, -2.05, 0.28, 1.45, 0.16, 12, 10);
    });

    // 6. Beret hat + ribbon accent (2 islands!)
    addPart("贝雷帽与帽徽", "cloth", 2, true, () => {
      addSphere(0.35, 20.1, 0.1, 2.05, 0.72, 2.0, 24, 12);
      addSphere(1.55, 20.3, 1.1, 0.42, 0.42, 0.25, 14, 10);
    });

    // 7. Mannequin body (hidden by '仅看服装'!)
    addPart("人台素体", "body", 4, false, () => {
      addSphere(0, 18.4, 0, 1.32, 1.52, 1.38, 24, 16); // head
      addLathe([[0.58, 16.1], [0.52, 17.2]], 18);       // neck
      addLathe([[1.22, 11.0], [1.2, 13.0], [1.5, 15.2], [0.8, 16.1]], 24); // torso
      addLathe([[0.42, 0.1], [0.5, 5.2], [0.66, 10.6]], 18, -0.78, 0, 0);  // left leg
      addLathe([[0.42, 0.1], [0.5, 5.2], [0.66, 10.6]], 18, 0.78, 0, 0);   // right leg
    });

    return buildIslandsAndPack(
      { modelName: "示例 · 分层礼服人偶", format: "内置示例" },
      new Float32Array(verts),
      new Uint32Array(indices),
      matSpecs,
      texturesMeta
    );
  }

  // ─────────────────── Unified File Ingestion Entrypoint ───────────────────
  async function loadFromBrowserFiles(fileList, onProgress) {
    const files = Array.from(fileList || []);
    if (files.length === 0) throw new Error("未选择任何文件");

    let allEntries = [];
    let unsupportedArchive = null;
    for (const f of files) {
      const name = f.webkitRelativePath || f.name;
      if (/\.(rar|7z)$/i.test(f.name)) {
        unsupportedArchive = f.name;
        continue;
      }
      if (/\.zip$/i.test(f.name)) {
        if (onProgress) onProgress(`读取压缩包 ${f.name}...`);
        const buf = await f.arrayBuffer();
        const extracted = await extractZip(buf, onProgress);
        allEntries.push(...extracted);
      } else {
        const buf = await f.arrayBuffer();
        allEntries.push({ name, altNames: [], data: new Uint8Array(buf) });
      }
    }

    // Prioritize PMX -> GLB -> OBJ
    const pmx = allEntries.find((e) => /\.pmx$/i.test(e.name));
    if (pmx) return await parsePmx(pmx, allEntries, onProgress);

    const glb = allEntries.find((e) => /\.glb$/i.test(e.name));
    if (glb) return await parseGlb(glb, onProgress);

    const obj = allEntries.find((e) => /\.obj$/i.test(e.name));
    if (obj) return await parseObj(obj, allEntries, onProgress);

    if (unsupportedArchive) {
      throw new Error(`浏览器暂不支持直接解压 ${unsupportedArchive}（.rar/.7z），请先解压成文件夹（电脑可直接拖入）或重新打成 .zip 再选`);
    }

    throw new Error("未找到可识别的 3D 模型文件（支持 .zip / .pmx / .glb / .obj）");
  }

  window.ClothParsers = {
    loadFromBrowserFiles,
    buildDemoModel,
  };
})();
