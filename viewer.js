(() => {
  "use strict";

  // ─────────────────── Matrix Math ───────────────────
  function mat4Identity() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  function mat4Multiply(a, b) {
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

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const nf = 1.0 / (near - far);
    const out = new Float32Array(16);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[14] = (2 * far * near) * nf;
    return out;
  }

  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    const zlen = Math.hypot(zx, zy, zz) || 1;
    zx /= zlen; zy /= zlen; zz /= zlen;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    const xlen = Math.hypot(xx, xy, xz) || 1;
    xx /= xlen; xy /= xlen; xz /= xlen;

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    const out = new Float32Array(16);
    out[0] = xx; out[4] = xy; out[8]  = xz; out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[1] = yx; out[5] = yy; out[9]  = yz; out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[2] = zx; out[6] = zy; out[10] = zz; out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
  }

  // ─────────────────── Shaders ───────────────────
  const MAIN_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNormal;
  layout(location = 2) in vec2 aUv;

  uniform mat4 uViewProj;
  uniform vec3 uOffset;

  out vec3 vWorldPos;
  out vec3 vNormal;
  out vec2 vUv;

  void main() {
    vec3 wp = aPos + uOffset;
    vWorldPos = wp;
    vNormal = aNormal;
    vUv = aUv;
    gl_Position = uViewProj * vec4(wp, 1.0);
  }`;

  const MAIN_FS = `#version 300 es
  precision highp float;

  in vec3 vWorldPos;
  in vec3 vNormal;
  in vec2 vUv;

  uniform sampler2D uTex;
  uniform vec4 uDiffuse;
  uniform float uAlphaMul;
  uniform float uAlphaCut;
  uniform int uMode;
  uniform vec3 uCamPos;
  uniform float uSelected;

  out vec4 fragColor;

  void main() {
    vec4 tex = texture(uTex, vUv);
    float alpha = tex.a * uDiffuse.a * uAlphaMul;
    if (uAlphaCut > 0.0 && tex.a < uAlphaCut) {
      discard;
    }

    vec3 base = tex.rgb * uDiffuse.rgb;
    vec3 N = normalize(vNormal);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(uCamPos - vWorldPos);

    vec3 color;
    if (uMode == 1) {
      color = base;
    } else if (uMode == 2) {
      vec3 clay = vec3(0.84, 0.85, 0.88);
      vec3 L1 = normalize(vec3(0.45, 0.72, 0.55));
      vec3 L2 = normalize(vec3(-0.6, 0.25, -0.45));
      float d1 = max(dot(N, L1), 0.0) * 0.58;
      float d2 = max(dot(N, L2), 0.0) * 0.28;
      float hemi = mix(0.28, 0.45, N.y * 0.5 + 0.5);
      color = mix(clay * (hemi + d1 + d2), N * 0.5 + 0.5, 0.22);
    } else {
      vec3 L1 = normalize(vec3(0.28, 0.55, 0.78));
      vec3 L2 = normalize(vec3(-0.62, 0.28, -0.58));
      float wrap1 = clamp((dot(N, L1) + 0.5) / 1.5, 0.0, 1.0);
      float wrap2 = clamp((dot(N, L2) + 0.5) / 1.5, 0.0, 1.0);
      float hemi = mix(0.76, 0.88, N.y * 0.5 + 0.5);
      float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.10;
      vec3 light = vec3(hemi) + vec3(0.22, 0.21, 0.20) * wrap1 + vec3(0.12, 0.13, 0.16) * wrap2;
      color = base * min(light, vec3(1.12)) + vec3(rim * 0.9, rim * 0.95, rim);
    }

    if (uSelected > 0.5) {
      float rimSel = pow(1.0 - max(dot(N, V), 0.0), 2.2);
      vec3 hi = vec3(0.28, 0.72, 1.0);
      color = mix(color, hi, 0.18 + rimSel * 0.42);
    }

    fragColor = vec4(color, alpha);
  }`;

  const PICK_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 aPos;
  layout(location = 2) in vec2 aUv;
  uniform mat4 uViewProj;
  uniform vec3 uOffset;
  out vec2 vUv;
  void main() {
    vUv = aUv;
    gl_Position = uViewProj * vec4(aPos + uOffset, 1.0);
  }`;

  const PICK_FS = `#version 300 es
  precision highp float;
  in vec2 vUv;
  uniform sampler2D uTex;
  uniform float uAlphaCut;
  uniform vec3 uPickColor;
  out vec4 fragColor;
  void main() {
    if (uAlphaCut > 0.0 && texture(uTex, vUv).a < uAlphaCut) discard;
    fragColor = vec4(uPickColor, 1.0);
  }`;

  const WIRE_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 aPos;
  uniform mat4 uViewProj;
  uniform vec3 uOffset;
  void main() {
    vec4 pos = uViewProj * vec4(aPos + uOffset, 1.0);
    pos.z -= 0.00018 * pos.w;
    gl_Position = pos;
  }`;

  const WIRE_FS = `#version 300 es
  precision highp float;
  uniform vec4 uColor;
  out vec4 fragColor;
  void main() { fragColor = uColor; }`;

  // ─────────────────── ClothViewer Class ───────────────────
  class ClothViewer {
    constructor(canvas, state, callbacks) {
      this.canvas = canvas;
      this.state = state;
      this.cb = callbacks || {};

      const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, preserveDrawingBuffer: false });
      if (!gl) throw new Error("当前浏览器不支持 WebGL2，请升级到新版 Safari / Chrome / Edge。");
      this.gl = gl;

      this.mainProg = this._progInfo(MAIN_VS, MAIN_FS, [
        "uViewProj", "uOffset", "uTex", "uDiffuse", "uAlphaMul", "uAlphaCut", "uMode", "uCamPos", "uSelected",
      ]);
      this.pickProg = this._progInfo(PICK_VS, PICK_FS, [
        "uViewProj", "uOffset", "uTex", "uAlphaCut", "uPickColor",
      ]);
      this.wireProg = this._progInfo(WIRE_VS, WIRE_FS, [
        "uViewProj", "uOffset", "uColor",
      ]);

      this.whiteTex = this._createWhiteTex();
      this.meta = null;
      this.rawIndices = null;
      this.vao = null;
      this.vbo = null;
      this.ibo = null;
      this.textures = [];
      this.blobUrls = [];
      this.wireCache = new Map();

      this.pickFbo = null;
      this.pickTex = null;
      this.pickDepth = null;
      this.pickW = 0;
      this.pickH = 0;

      this.modelScale = 23.0;
      this.cam = {
        theta: 0, phi: 1.5, radius: 36,
        target: [0, 11.5, 0],
        goalTheta: 0, goalPhi: 1.5, goalRadius: 36,
        goalTarget: [0, 11.5, 0],
        animating: false,
        eye: [0, 11.5, 36],
        viewProj: mat4Identity(),
      };

      this.needsRender = true;
      this._bindInputs();
      this._startLoop();
    }

    _compile(type, src) {
      const gl = this.gl;
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const info = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error("Shader error: " + info);
      }
      return s;
    }

    _progInfo(vsSrc, fsSrc, uniforms) {
      const gl = this.gl;
      const vs = this._compile(gl.VERTEX_SHADER, vsSrc);
      const fs = this._compile(gl.FRAGMENT_SHADER, fsSrc);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error("Program link error: " + gl.getProgramInfoLog(prog));
      }
      const u = {};
      for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
      return { prog, u };
    }

    _createWhiteTex() {
      const gl = this.gl;
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return t;
    }

    disposeModel() {
      const gl = this.gl;
      if (this.vao) { gl.deleteVertexArray(this.vao); this.vao = null; }
      if (this.vbo) { gl.deleteBuffer(this.vbo); this.vbo = null; }
      if (this.ibo) { gl.deleteBuffer(this.ibo); this.ibo = null; }
      for (const t of this.textures) {
        if (t && t !== this.whiteTex) gl.deleteTexture(t);
      }
      this.textures = [];
      for (const entry of this.wireCache.values()) gl.deleteBuffer(entry.buf);
      this.wireCache.clear();
      for (const u of this.blobUrls) {
        try { URL.revokeObjectURL(u); } catch {}
      }
      this.blobUrls = [];
      this.meta = null;
      this.rawIndices = null;
    }

    async loadModel(parsed, onProgress) {
      this.disposeModel();
      const gl = this.gl;
      this.meta = parsed.meta;
      this.rawIndices = parsed.indexData;

      for (const t of parsed.meta.textures) {
        if (t.isBlobUrl && t.url) this.blobUrls.push(t.url);
      }

      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);

      this.vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, parsed.vertexData, gl.STATIC_DRAW);

      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);

      this.ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, parsed.indexData, gl.STATIC_DRAW);
      gl.bindVertexArray(null);

      // Compute model scale for responsive camera & explode magnitudes
      const dx = this.meta.bboxMax[0] - this.meta.bboxMin[0];
      const dy = this.meta.bboxMax[1] - this.meta.bboxMin[1];
      const dz = this.meta.bboxMax[2] - this.meta.bboxMin[2];
      this.modelScale = Math.max(0.1, Math.max(dy, Math.hypot(dx, dz) * 0.75));

      this.resetView("front", false);

      // Load textures into WebGL
      const texList = this.meta.textures;
      this.textures = new Array(texList.length).fill(this.whiteTex);
      let loaded = 0;

      await Promise.all(texList.map((tm) => new Promise((resolve) => {
        if (!tm.url) { resolve(); return; }
        const img = new Image();
        img.onload = () => {
          const t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
          this.textures[tm.index] = t;
          loaded++;
          if (onProgress) onProgress(`上传 GPU 贴图 (${loaded}/${texList.length})...`);
          this.requestRender();
          resolve();
        };
        img.onerror = () => resolve();
        img.src = tm.url;
      })));

      this.requestRender();
    }

    requestRender() {
      this.needsRender = true;
    }

    getIslandOffset(isl, mat) {
      const s = this.state;
      const applyGlobal = !s.explodeClothOnly || mat.category === "cloth";
      const globalAmt = applyGlobal ? s.explode * this.modelScale * 0.34 : 0;
      const pullAmt = (s.pullOuts.get(isl.id) || 0) * this.modelScale * 0.24;
      const total = globalAmt + pullAmt;
      if (total === 0) return [0, 0, 0];
      return [isl.explodeDir[0] * total, isl.explodeDir[1] * total, isl.explodeDir[2] * total];
    }

    _animateCam(theta, phi, radius, target, animate = true) {
      const c = this.cam;
      const minR = this.modelScale * 0.03;
      const maxR = this.modelScale * 5.0;
      c.goalTheta = theta;
      c.goalPhi = Math.max(0.06, Math.min(Math.PI - 0.06, phi));
      c.goalRadius = Math.max(minR, Math.min(maxR, radius));
      c.goalTarget = [...target];
      if (!animate) {
        c.theta = c.goalTheta;
        c.phi = c.goalPhi;
        c.radius = c.goalRadius;
        c.target = [...c.goalTarget];
        c.animating = false;
      } else {
        c.animating = true;
      }
      this.requestRender();
    }

    resetView(preset = "front", animate = true) {
      if (!this.meta) return;
      const [cx, cy, cz] = this.meta.center;
      const h = this.modelScale;
      const isNarrow = (this.canvas.clientWidth || window.innerWidth) < 860;
      const dist = h * (isNarrow ? 2.15 : 1.82);
      const ty = cy + h * (isNarrow ? 0.01 : 0.03);

      if (preset === "back") this._animateCam(Math.PI, 1.50, dist, [cx, ty, cz], animate);
      else if (preset === "left") this._animateCam(-Math.PI * 0.5, 1.50, dist, [cx, ty, cz], animate);
      else if (preset === "right") this._animateCam(Math.PI * 0.5, 1.50, dist, [cx, ty, cz], animate);
      else if (preset === "top") this._animateCam(0, 0.14, dist * 1.05, [cx, cy, cz], animate);
      else this._animateCam(0, 1.50, dist, [cx, ty, cz], animate);
    }

    focusIsland(islandId) {
      if (!this.meta || islandId < 0 || islandId >= this.meta.islands.length) return;
      const isl = this.meta.islands[islandId];
      const mat = this.meta.materials[isl.matIndex];
      const off = this.getIslandOffset(isl, mat);
      const cx = isl.center[0] + off[0];
      const cy = isl.center[1] + off[1];
      const cz = isl.center[2] + off[2];
      const size = Math.hypot(
        isl.bboxMax[0] - isl.bboxMin[0],
        isl.bboxMax[1] - isl.bboxMin[1],
        isl.bboxMax[2] - isl.bboxMin[2]
      );
      const dist = Math.max(this.modelScale * 0.12, Math.min(this.modelScale * 1.6, size * 2.0));
      this._animateCam(this.cam.theta, this.cam.phi, dist, [cx, cy, cz], true);
    }

    _updateCam() {
      const canvas = this.canvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = canvas.clientWidth || 1;
      const ch = canvas.clientHeight || 1;
      const w = Math.max(1, Math.round(cw * dpr));
      const h = Math.max(1, Math.round(ch * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const c = this.cam;
      if (c.animating) {
        const k = 0.22;
        c.theta += (c.goalTheta - c.theta) * k;
        c.phi += (c.goalPhi - c.phi) * k;
        c.radius += (c.goalRadius - c.radius) * k;
        c.target[0] += (c.goalTarget[0] - c.target[0]) * k;
        c.target[1] += (c.goalTarget[1] - c.target[1]) * k;
        c.target[2] += (c.goalTarget[2] - c.target[2]) * k;
        if (
          Math.abs(c.goalTheta - c.theta) < 0.002 &&
          Math.abs(c.goalPhi - c.phi) < 0.002 &&
          Math.abs(c.goalRadius - c.radius) < this.modelScale * 0.001 &&
          Math.hypot(c.goalTarget[0] - c.target[0], c.goalTarget[1] - c.target[1], c.goalTarget[2] - c.target[2]) < this.modelScale * 0.001
        ) {
          c.theta = c.goalTheta; c.phi = c.goalPhi; c.radius = c.goalRadius;
          c.target = [...c.goalTarget];
          c.animating = false;
        } else {
          this.needsRender = true;
        }
      }

      const sp = Math.sin(c.phi), cp = Math.cos(c.phi);
      const st = Math.sin(c.theta), ct = Math.cos(c.theta);
      c.eye = [
        c.target[0] + c.radius * sp * st,
        c.target[1] + c.radius * cp,
        c.target[2] + c.radius * sp * ct,
      ];

      const near = Math.max(0.005, this.modelScale * 0.003);
      const far = Math.max(100, this.modelScale * 20);
      const proj = mat4Perspective((38 * Math.PI) / 180, w / h, near, far);
      const view = mat4LookAt(c.eye, c.target, [0, 1, 0]);
      c.viewProj = mat4Multiply(proj, view);
      return { w, h };
    }

    _getWireBuf(islandId) {
      const cached = this.wireCache.get(islandId);
      if (cached) return cached;
      const gl = this.gl;
      const isl = this.meta.islands[islandId];
      const start = isl.indexOffset;
      const tris = isl.triCount;
      const lines = new Uint32Array(tris * 6);
      let o = 0;
      for (let t = 0; t < tris; t++) {
        const a = this.rawIndices[start + t * 3];
        const b = this.rawIndices[start + t * 3 + 1];
        const c = this.rawIndices[start + t * 3 + 2];
        lines[o++] = a; lines[o++] = b;
        lines[o++] = b; lines[o++] = c;
        lines[o++] = c; lines[o++] = a;
      }
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lines, gl.STATIC_DRAW);
      const entry = { buf, count: lines.length };
      this.wireCache.set(islandId, entry);
      return entry;
    }

    _render() {
      const gl = this.gl;
      const { w, h } = this._updateCam();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!this.meta || !this.vao) return;

      const s = this.state;
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.useProgram(this.mainProg.prog);
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);

      gl.uniformMatrix4fv(this.mainProg.u.uViewProj, false, this.cam.viewProj);
      gl.uniform3fv(this.mainProg.u.uCamPos, this.cam.eye);
      gl.uniform1i(this.mainProg.u.uMode, s.renderMode);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(this.mainProg.u.uTex, 0);

      const opaque = [];
      const trans = [];
      for (const mat of this.meta.materials) {
        if (s.hiddenMats.has(mat.index)) continue;
        const isGhost = s.ghostMats.has(mat.index);
        if (mat.alpha < 0.99 || isGhost) trans.push({ mat, isGhost });
        else opaque.push({ mat, isGhost: false });
      }

      const drawPass = (list, isTrans) => {
        if (isTrans) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
        } else {
          gl.disable(gl.BLEND);
          gl.depthMask(true);
        }

        for (const { mat, isGhost } of list) {
          const tex = mat.texIndex >= 0 && this.textures[mat.texIndex] ? this.textures[mat.texIndex] : this.whiteTex;
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.uniform4fv(this.mainProg.u.uDiffuse, mat.diffuse);
          gl.uniform1f(this.mainProg.u.uAlphaMul, isGhost ? 0.28 : 1.0);
          gl.uniform1f(this.mainProg.u.uAlphaCut, isTrans ? 0.01 : 0.22);

          if (mat.doubleSided || isGhost) {
            gl.disable(gl.CULL_FACE);
          } else {
            gl.enable(gl.CULL_FACE);
            gl.cullFace(gl.BACK);
          }

          for (const iid of mat.islandIds) {
            if (s.hiddenIslands.has(iid)) continue;
            const isl = this.meta.islands[iid];
            gl.uniform3fv(this.mainProg.u.uOffset, this.getIslandOffset(isl, mat));
            gl.uniform1f(this.mainProg.u.uSelected, iid === s.selectedIsland ? 1.0 : 0.0);
            gl.drawElements(gl.TRIANGLES, isl.indexCount, gl.UNSIGNED_INT, isl.indexOffset * 4);
          }
        }
      };

      drawPass(opaque, false);
      drawPass(trans, true);
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);

      if (s.wireframe) {
        gl.useProgram(this.wireProg.prog);
        gl.uniformMatrix4fv(this.wireProg.u.uViewProj, false, this.cam.viewProj);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

        const drawWire = (iid, color) => {
          const isl = this.meta.islands[iid];
          if (s.hiddenMats.has(isl.matIndex) || s.hiddenIslands.has(iid)) return;
          const mat = this.meta.materials[isl.matIndex];
          const wbuf = this._getWireBuf(iid);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wbuf.buf);
          gl.uniform3fv(this.wireProg.u.uOffset, this.getIslandOffset(isl, mat));
          gl.uniform4fv(this.wireProg.u.uColor, color);
          gl.drawElements(gl.LINES, wbuf.count, gl.UNSIGNED_INT, 0);
        };

        if (s.selectedIsland >= 0) {
          drawWire(s.selectedIsland, [0.42, 0.85, 1.0, 0.72]);
        } else {
          for (const isl of this.meta.islands) {
            if (this.meta.materials[isl.matIndex].category !== "cloth") continue;
            drawWire(isl.id, [0.75, 0.88, 1.0, 0.16]);
          }
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
        gl.disable(gl.BLEND);
      }

      gl.bindVertexArray(null);
    }

    _ensurePickFbo(w, h) {
      if (this.pickFbo && this.pickW === w && this.pickH === h) return;
      const gl = this.gl;
      if (this.pickFbo) gl.deleteFramebuffer(this.pickFbo);
      if (this.pickTex) gl.deleteTexture(this.pickTex);
      if (this.pickDepth) gl.deleteRenderbuffer(this.pickDepth);
      this.pickW = w;
      this.pickH = h;

      this.pickTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.pickTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

      this.pickDepth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.pickDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);

      this.pickFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.pickTex, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.pickDepth);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    pickAt(clientX, clientY) {
      if (!this.meta || !this.vao) return -1;
      const gl = this.gl;
      const rect = this.canvas.getBoundingClientRect();
      // Cap picking FBO to CSS resolution (dpr=1) for snappy mobile/iPhone VRAM safety
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const px = Math.floor(clientX - rect.left);
      const py = Math.floor(rect.height - (clientY - rect.top));
      if (px < 0 || py < 0 || px >= w || py >= h) return -1;

      this._ensurePickFbo(w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);

      gl.useProgram(this.pickProg.prog);
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
      gl.uniformMatrix4fv(this.pickProg.u.uViewProj, false, this.cam.viewProj);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(this.pickProg.u.uTex, 0);

      const s = this.state;
      for (const mat of this.meta.materials) {
        if (s.hiddenMats.has(mat.index) || mat.alpha < 0.1) continue;
        const tex = mat.texIndex >= 0 && this.textures[mat.texIndex] ? this.textures[mat.texIndex] : this.whiteTex;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1f(this.pickProg.u.uAlphaCut, mat.alpha >= 0.99 ? 0.22 : 0.05);
        if (mat.doubleSided) gl.disable(gl.CULL_FACE);
        else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }

        for (const iid of mat.islandIds) {
          if (s.hiddenIslands.has(iid)) continue;
          const isl = this.meta.islands[iid];
          const code = iid + 1;
          gl.uniform3f(
            this.pickProg.u.uPickColor,
            (code & 0xff) / 255,
            ((code >> 8) & 0xff) / 255,
            ((code >> 16) & 0xff) / 255
          );
          gl.uniform3fv(this.pickProg.u.uOffset, this.getIslandOffset(isl, mat));
          gl.drawElements(gl.TRIANGLES, isl.indexCount, gl.UNSIGNED_INT, isl.indexOffset * 4);
        }
      }

      const pixel = new Uint8Array(4);
      gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindVertexArray(null);
      gl.disable(gl.CULL_FACE);

      const code = pixel[0] | (pixel[1] << 8) | (pixel[2] << 16);
      return code === 0 ? -1 : code - 1;
    }

    _panBy(dx, dy) {
      const c = this.cam;
      const scale = c.radius * 0.0014;
      const rightX = Math.cos(c.theta);
      const rightZ = -Math.sin(c.theta);
      c.target[0] -= rightX * dx * scale;
      c.target[2] -= rightZ * dx * scale;
      c.target[1] += dy * scale;
    }

    _bindInputs() {
      const canvas = this.canvas;
      const pointers = new Map(); // pointerId -> { x, y, button, shiftKey }
      let primaryMoved = 0;
      let hadMultiTouch = false;
      let prevPinchDist = 0;
      let prevMidX = 0;
      let prevMidY = 0;
      let lastTapTime = 0;
      let lastTapX = 0;
      let lastTapY = 0;

      canvas.addEventListener("contextmenu", (e) => e.preventDefault());

      canvas.addEventListener("pointerdown", (e) => {
        if (!this.meta) return;
        this.cam.animating = false;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shiftKey: e.shiftKey });
        try { canvas.setPointerCapture(e.pointerId); } catch {}

        if (pointers.size === 1) {
          primaryMoved = 0;
          hadMultiTouch = false;
        } else if (pointers.size === 2) {
          hadMultiTouch = true;
          const [p1, p2] = Array.from(pointers.values());
          prevPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
          prevMidX = (p1.x + p2.x) * 0.5;
          prevMidY = (p1.y + p2.y) * 0.5;
        }
      });

      canvas.addEventListener("pointermove", (e) => {
        const cur = pointers.get(e.pointerId);
        if (!cur) return;
        const dx = e.clientX - cur.x;
        const dy = e.clientY - cur.y;
        cur.x = e.clientX;
        cur.y = e.clientY;

        if (pointers.size === 1) {
          primaryMoved += Math.hypot(dx, dy);
          const isPan = cur.button === 1 || (cur.button === 0 && (cur.shiftKey || e.shiftKey));
          if (isPan) {
            this._panBy(dx, dy);
          } else {
            this.cam.theta -= dx * 0.0085;
            this.cam.phi = Math.max(0.06, Math.min(Math.PI - 0.06, this.cam.phi - dy * 0.0085));
          }
          this.requestRender();
        } else if (pointers.size >= 2) {
          const [p1, p2] = Array.from(pointers.values());
          const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
          const midX = (p1.x + p2.x) * 0.5;
          const midY = (p1.y + p2.y) * 0.5;

          if (prevPinchDist > 0) {
            const ratio = prevPinchDist / dist;
            const minR = this.modelScale * 0.03;
            const maxR = this.modelScale * 5.0;
            this.cam.radius = Math.max(minR, Math.min(maxR, this.cam.radius * ratio));
            this._panBy(midX - prevMidX, midY - prevMidY);
          }
          prevPinchDist = dist;
          prevMidX = midX;
          prevMidY = midY;
          this.requestRender();
        }
      });

      const endPointer = (e) => {
        const info = pointers.get(e.pointerId);
        if (!info) return;
        const wasSingle = pointers.size === 1 && !hadMultiTouch;
        pointers.delete(e.pointerId);
        try { canvas.releasePointerCapture(e.pointerId); } catch {}

        if (pointers.size < 2) prevPinchDist = 0;

        // Tap / Click to select island; double-tap to focus
        if (wasSingle && primaryMoved < 8 && (info.button === 0 || e.pointerType === "touch")) {
          const picked = this.pickAt(e.clientX, e.clientY);
          if (this.cb.onPick) this.cb.onPick(picked);

          const now = performance.now();
          if (picked >= 0 && now - lastTapTime < 320 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 28) {
            this.focusIsland(picked);
            lastTapTime = 0;
          } else {
            lastTapTime = now;
            lastTapX = e.clientX;
            lastTapY = e.clientY;
          }
        }
      };

      canvas.addEventListener("pointerup", endPointer);
      canvas.addEventListener("pointercancel", endPointer);

      canvas.addEventListener("wheel", (e) => {
        if (!this.meta) return;
        e.preventDefault();
        this.cam.animating = false;
        const factor = Math.exp(e.deltaY * 0.0011);
        const minR = this.modelScale * 0.03;
        const maxR = this.modelScale * 5.0;
        this.cam.radius = Math.max(minR, Math.min(maxR, this.cam.radius * factor));
        this.requestRender();
      }, { passive: false });
    }

    _startLoop() {
      const tick = () => {
        if (this.needsRender) {
          this.needsRender = false;
          this._render();
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  window.ClothViewer = ClothViewer;
})();
