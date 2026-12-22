import * as THREE from 'three';
import { EffectComposer } from './lib/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from './lib/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './lib/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './lib/jsm/postprocessing/OutputPass.js';

/* ───────── 基础 ───────── */
const R = 26;            // 太极台半径（米）
const TER = 47;          // 外圈平台半径
const TER_Y = -2.4;      // 外圈平台高度
const SEA_Y = -78;       // 云海高度
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.35;

const scene = new THREE.Scene();
const FOG = new THREE.Color().setRGB(0.028, 0.062, 0.115);
scene.fog = new THREE.FogExp2(FOG, 0.0015);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 9000);
const uTime = { value: 0 };
const MOON = new THREE.Vector3(-0.42, 0.52, -0.74).normalize();
const GLOW = new THREE.Vector3(0.85, 0, -0.5).normalize();

/* 随机与噪声 */
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function h3(x, y, z) { let n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return n - Math.floor(n); }
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let xf = x - xi, yf = y - yi, zf = z - zi;
  xf = xf * xf * (3 - 2 * xf); yf = yf * yf * (3 - 2 * yf); zf = zf * zf * (3 - 2 * zf);
  const L = (a, b, t) => a + (b - a) * t;
  return L(L(L(h3(xi, yi, zi), h3(xi + 1, yi, zi), xf), L(h3(xi, yi + 1, zi), h3(xi + 1, yi + 1, zi), xf), yf),
           L(L(h3(xi, yi, zi + 1), h3(xi + 1, yi, zi + 1), xf), L(h3(xi, yi + 1, zi + 1), h3(xi + 1, yi + 1, zi + 1), xf), yf), zf);
}
function fbm(x, y, z, o = 4) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += a * vnoise(x * f, y * f, z * f); a *= 0.5; f *= 2.03; } return s; }
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const GLSL_NOISE = `
float hash(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){ vec3 i=floor(x); vec3 f=fract(x); f=f*f*(3.0-2.0*f);
 return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ float s=0.,a=.5; for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=.5; } return s; }
`;

/* ───────── 天 ───────── */
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { uTime, uFog: { value: FOG }, uMoon: { value: MOON }, uGlow: { value: GLOW } },
  vertexShader: `varying vec3 vDir; void main(){ vDir=position; vec4 p=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p; }`,
  fragmentShader: `
  varying vec3 vDir; uniform float uTime; uniform vec3 uFog,uMoon,uGlow; ${GLSL_NOISE}
  mat3 rotAxis(vec3 a,float t){ float c=cos(t),s=sin(t); float k=1.-c; return mat3(k*a.x*a.x+c,k*a.x*a.y-s*a.z,k*a.x*a.z+s*a.y, k*a.x*a.y+s*a.z,k*a.y*a.y+c,k*a.y*a.z-s*a.x, k*a.x*a.z-s*a.y,k*a.y*a.z+s*a.x,k*a.z*a.z+c); }
  float stars(vec3 d,float sc,float th){ vec3 p=d*sc; vec3 id=floor(p); vec3 f=fract(p)-.5; float r=hash(id);
    vec3 o=vec3(hash(id+1.3),hash(id+2.7),hash(id+4.1))-.5; float s=smoothstep(.16,.0,length(f-o*.6));
    float tw=.6+.4*sin(uTime*(1.5+r*3.)+r*40.); return step(th,r)*s*tw*(.4+r*r*1.2); }
  void main(){
    vec3 d=normalize(vDir); float h=d.y;
    vec3 col=mix(uFog, vec3(.022,.06,.14), smoothstep(-.03,.3,h));
    col=mix(col, vec3(.004,.012,.04), smoothstep(.18,.95,h));
    float az=max(dot(normalize(d.xz),normalize(uGlow.xz)),0.);
    float gl=pow(az,2.5)*exp(-abs(h)*6.5);
    col+=vec3(1.0,.40,.12)*gl*.7 + vec3(.9,.25,.25)*pow(az,6.)*exp(-abs(h)*16.)*.5;
    vec3 dr=rotAxis(normalize(vec3(.25,.78,-.57)), uTime*.006)*d;
    float band=exp(-pow(dot(dr,normalize(vec3(.55,.25,.8)))*4.2,2.));
    float mw=band*fbm(dr*5.+3.)*1.3;
    float up=smoothstep(.02,.35,h);
    float st=stars(dr,150.,.985)+stars(dr,260.,.975)*.7+stars(dr,90.,.992)*1.6;
    st+= (stars(dr,340.,.93)*.6)*band*2.;
    col+=up*(vec3(.75,.85,1.)*st*1.6 + vec3(.22,.3,.5)*mw*.55);
    float m=dot(d,uMoon);
    col+=vec3(.55,.7,1.)*pow(max(m,0.),90.)*.35 + vec3(.5,.65,1.)*pow(max(m,0.),12.)*.10;
    col=mix(col, vec3(1.25,1.3,1.35)*(.85+.3*noise(d*90.)), smoothstep(.99945,.99965,m));
    gl_FragColor=vec4(col,1.);
  }` });
const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 32), skyMat);
sky.scale.setScalar(60); sky.frustumCulled = false; scene.add(sky);
{ // 环境反射
  const es = new THREE.Scene(); es.add(new THREE.Mesh(sky.geometry, skyMat));
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(es, 0, 1, 1000).texture; scene.environmentIntensity = 0.9; pm.dispose();
}

/* ───────── 光 ───────── */
scene.add(new THREE.HemisphereLight(0x5f86c4, 0x0c121c, 0.5));
const moon = new THREE.DirectionalLight(0xa9c8ff, 3.0);
moon.position.copy(MOON).multiplyScalar(160); moon.castShadow = true;
moon.shadow.mapSize.set(4096, 4096);
Object.assign(moon.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 20, far: 400 });
moon.shadow.bias = -0.0004; moon.shadow.normalBias = 0.06; scene.add(moon);
const warm = new THREE.DirectionalLight(0xff9a55, 0.55); warm.position.copy(GLOW).multiplyScalar(100).setY(18); scene.add(warm);

/* ───────── 贴图 ───────── */
function stoneTile(size, base, joint, slabsX, slabsY, seed) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  const img = g.createImageData(size, size), d = img.data;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size; const row = Math.floor(v * slabsY);
    const uu = u * slabsX + (row % 2) * 0.5; const col = Math.floor(uu) % slabsX;
    const fx = uu - Math.floor(uu), fy = v * slabsY - row;
    const j = Math.min(fx, 1 - fx) * (1 / slabsX) < 0.004 || Math.min(fy, 1 - fy) * (1 / slabsY) < 0.004;
    const tint = 0.86 + 0.28 * h3(col, row, seed);
    // 平铺噪声：把坐标卷到环面上
    const a = u * Math.PI * 2, b = v * Math.PI * 2;
    const n = fbm(Math.cos(a) * 2 + seed, Math.sin(a) * 2 + Math.cos(b) * 2, Math.sin(b) * 2, 5);
    const gr = h3(x, y, seed) * 0.08;
    let k = tint * (0.72 + 0.6 * n) + gr - 0.04; if (j) k *= joint;
    const i = (y * size + x) * 4; d[i] = base[0] * k; d[i + 1] = base[1] * k; d[i + 2] = base[2] * k; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const texStone = stoneTile(512, [150, 156, 160], 0.45, 4, 6, 3);
const texRock = stoneTile(512, [128, 136, 146], 0.9, 1, 1, 11);
const texRockBump = (() => { const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const a = x / S * 6.283, b = y / S * 6.283;
    const st = fbm(Math.cos(a) * 9, Math.sin(a) * 9, Math.cos(b) * 0.9 + Math.sin(b) * 0.9, 4);            // 竖向纹理
    const cr = Math.abs(fbm(Math.cos(a) * 3 + 5, Math.sin(a) * 3 + Math.cos(b) * 3, Math.sin(b) * 3, 4) - 0.5); // 裂隙
    const ly = fbm(Math.cos(b) * 6, Math.sin(b) * 6, Math.cos(a) * 0.7, 3);                                   // 横向层理
    const v = Math.max(0, Math.min(255, (st * 0.6 + ly * 0.3 + sstep(0, 0.06, cr) * 0.35) * 255)); const i = (y * S + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; })();
function softTex(size, fn) { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); fn(g, size); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
const texMist = softTex(256, (g, s) => {
  const img = g.createImageData(s, s), d = img.data;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const u = x / s * 2 - 1, v = y / s * 2 - 1; const r = Math.sqrt(u * u * 0.8 + v * v * 2.2);
    const n = fbm(x / 40, y / 28, 5.5, 4); const a = Math.max(0, 1 - r) ** 1.6 * (0.35 + 1.1 * n);
    const i = (y * s + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.min(255, a * 255);
  } g.putImageData(img, 0, 0);
});
const texGlow = softTex(128, (g, s) => { const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,220,170,.55)'); gr.addColorStop(1, 'rgba(255,160,80,0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s); });

const M = {
  stone: new THREE.MeshStandardMaterial({ map: texStone, color: 0xb9c2cc, roughness: 0.86, metalness: 0 }),
  stoneDark: new THREE.MeshStandardMaterial({ map: texStone, color: 0x76828f, roughness: 0.9 }),
  bronze: new THREE.MeshStandardMaterial({ color: 0x9a7440, roughness: 0.36, metalness: 0.95 }),
  bronzeOld: new THREE.MeshStandardMaterial({ color: 0x4f6a5c, roughness: 0.55, metalness: 0.8 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xd9a84e, roughness: 0.28, metalness: 1 }),
  red: new THREE.MeshStandardMaterial({ color: 0x8e2418, roughness: 0.6 }),
  tile: new THREE.MeshStandardMaterial({ color: 0x24343c, roughness: 0.5, metalness: 0.2 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x3a2a20, roughness: 0.85 }),
  bark: new THREE.MeshStandardMaterial({ color: 0x241d18, roughness: 0.95 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xff8a30, emissiveIntensity: 3.2, roughness: 0.5 }),
};
const shadow = o => { o.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return o; };
const focusables = [];

/* ───────── 山 ───────── */
function peakGeo(o) {
  const segA = o.segA || 56, segH = o.segH || 44, h = o.h, seed = o.seed || 1;
  const pos = [], uv = [], idx = [], crev = [];
  for (let j = 0; j <= segH; j++) {
    const v = j / segH; let y = v * h;
    for (let i = 0; i <= segA; i++) {
      const a = i / segA * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const prof = o.profile ? o.profile(v) : o.rBase + (o.rTop - o.rBase) * Math.pow(v, 0.75);
      const n = fbm(ca * 1.9 + seed, y * 0.014 + seed * 0.3, sa * 1.9, 4);
      const colm = fbm(ca * 5.5 + seed * 2, y * 0.004 + seed, sa * 5.5, 3);
      const flute = Math.pow(Math.abs(Math.sin(a * (o.flutes || 9) + n * 7 + seed)), 0.55);          // 竖向棱槽
      const yy = y * 0.05 + n * 2.5, led = (yy - Math.floor(yy)) < 0.22 ? 0.07 : 0;                 // 层层岩阶
      const fine = fbm(ca * 14 + seed, y * 0.09, sa * 14, 3) - 0.5;
      let amp = (o.flat ? 1 - sstep(0.88, 1, v) : 1) * (o.amp || 1);
      let r = prof * (1 + amp * ((n - 0.5) * 0.7 + (colm - 0.5) * 0.5 + (flute - 0.6) * 0.2 + led + fine * 0.16));
      crev.push(colm * 0.6 + flute * 0.4);
      if (!o.flat && v > 0.86) { const t = (v - 0.86) / 0.14; r *= Math.pow(Math.max(0, 1 - t * t), 0.5); }
      if (!o.flat) y *= 1 - 0.2 * fbm(ca * 1.3 + seed * 3, seed, sa * 1.3, 3) * sstep(0.5, 1, v);
      const lean = (o.lean || 0) * v * v * h;
      pos.push(ca * r + lean, y, sa * r); uv.push(i / segA * (o.uvA || 5), y / 46);
    }
  }
  for (let j = 0; j < segH; j++) for (let i = 0; i < segA; i++) { const a = j * (segA + 1) + i, b = a + segA + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  if (o.flat) { const c = pos.length / 3; pos.push(0, h, 0); uv.push(0.5, 0.5); const b = segH * (segA + 1); for (let i = 0; i < segA; i++) idx.push(b + i, c, b + i + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const nor = g.attributes.normal, col = new Float32Array(pos.length);
  for (let k = 0; k < pos.length / 3; k++) {
    const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2], ny = nor.getY(k);
    const n = fbm(x * 0.05 + seed, y * 0.05, z * 0.05, 3);
    const moss = sstep(0.42, 0.8, ny) * sstep(0.3, 0.6, n + 0.15);
    const strat = 0.82 + 0.3 * vnoise(seed, y * 0.35 + n * 3, 0);
    const low = 0.6 + 0.4 * sstep(0, 0.5, y / h);
    const ao = 0.45 + 0.75 * sstep(0.25, 0.7, crev[k] === undefined ? 0.6 : crev[k]);
    const rr = (0.42 + 0.3 * n) * strat * low * ao, gg = (0.47 + 0.3 * n) * strat * low * ao, bb = (0.56 + 0.32 * n) * strat * low * ao;
    col[k * 3] = rr * (1 - moss) + 0.07 * moss; col[k * 3 + 1] = gg * (1 - moss) + 0.17 * moss; col[k * 3 + 2] = bb * (1 - moss) + 0.12 * moss;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
}
const rockMat = new THREE.MeshStandardMaterial({ map: texRock, bumpMap: texRockBump, bumpScale: 5, vertexColors: true, roughness: 0.92, metalness: 0 });
const peaks = [];
function addPeak(x, z, topY, o) {
  const h = topY - (SEA_Y - 90); const m = new THREE.Mesh(peakGeo({ ...o, h }), rockMat);
  m.position.set(x, topY - h, z); m.rotation.y = (o.seed || 0) * 1.7; m.receiveShadow = !!o.shadow; m.castShadow = !!o.shadow; scene.add(m); m.userData = { x, z, topY, r: o.rTop || 10 }; peaks.push(m); return m;
}
// 主峰：顶宽、束腰、底阔
const mainPeak = addPeak(0, 0, TER_Y - 0.05, { flat: true, seed: 2.3, segA: 128, segH: 110, uvA: 9, shadow: true, flutes: 13,
  profile: v => 66 - 30 * sstep(0, 0.72, v) + 11.5 * sstep(0.76, 0.985, v) });
mainPeak.rotation.y = 0;
{
  const rd = rng(77);
  const ring = (n, d0, d1, t0, t1, r0, r1, segA, segH) => {
    for (let i = 0; i < n; i++) {
      const a = (i + rd() * 0.8) / n * Math.PI * 2, d = d0 + rd() * (d1 - d0);
      const rt = r0 + rd() * (r1 - r0), top = t0 + rd() * (t1 - t0);
      if (Math.abs(Math.cos(a) * d + 104) < 40 && Math.abs(Math.sin(a) * d - 10) < 40) continue;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      addPeak(x, z, top, { rTop: rt, rBase: rt * (1.25 + rd() * 0.6), seed: rd() * 50, lean: (rd() - 0.5) * 0.002, segA, segH, flutes: 6 + Math.floor(rd() * 8) });
      const comp = Math.floor(rd() * 3); // 伴生的细石柱
      for (let c = 0; c < comp; c++) { const b = rd() * 6.283, q = rt * (1.6 + rd() * 1.0), r2 = rt * (0.42 + rd() * 0.3);
        addPeak(x + Math.cos(b) * q, z + Math.sin(b) * q, top - (top - SEA_Y) * (0.15 + rd() * 0.35), { amp: 0.6, rTop: r2, rBase: r2 * (1.15 + rd() * 0.3), seed: rd() * 50, segA: Math.round(segA * 0.6), segH: Math.round(segH * 0.8), flutes: 5 + Math.floor(rd() * 5) }); }
    }
  };
  ring(9, 125, 215, -5, 120, 9, 18, 72, 80);
  ring(18, 270, 540, 20, 250, 16, 38, 56, 60);
  ring(34, 640, 1400, 90, 480, 36, 95, 36, 36);
}
// 桥那头的小峰
const sidePeak = addPeak(-104, 10, -9, { flat: true, rTop: 15, rBase: 22, seed: 9.1, segA: 72, segH: 80, shadow: true });

/* ───────── 云海 ───────── */
const sea = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000, 220, 220).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
  uniforms: { uTime, uFog: { value: FOG }, uMoon: { value: MOON }, uGlow: { value: GLOW } }, fog: false,
  vertexShader: `uniform float uTime; varying vec3 vW; varying float vH; ${GLSL_NOISE}
   void main(){ vec3 p=position; float n=fbm(vec3(p.xz*.0035+vec2(uTime*.006,uTime*.002),uTime*.01)); float n2=noise(vec3(p.xz*.012-uTime*.01,3.));
   vH=n*.75+n2*.25; p.y+=(vH-.45)*64.; vW=p; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
  fragmentShader: `uniform float uTime; uniform vec3 uFog,uMoon,uGlow; varying vec3 vW; varying float vH; ${GLSL_NOISE}
   void main(){ float d=fbm(vec3(vW.xz*.018+vec2(uTime*.02,-uTime*.008),uTime*.02));
    float k=smoothstep(.28,.72,vH*.75+d*.4);
    vec3 lo=vec3(.01,.026,.055), hi=vec3(.13,.21,.36);
    vec3 col=mix(lo,hi,k*k);
    vec3 v=normalize(vW-cameraPosition); float back=pow(max(dot(normalize(v.xz),normalize(uMoon.xz)),0.),3.);
    col+=vec3(.35,.5,.8)*back*k*k*.45;
    float w=pow(max(dot(normalize(v.xz),normalize(uGlow.xz)),0.),4.); col+=vec3(1.,.45,.2)*w*k*.22;
    float dist=length(vW.xz-cameraPosition.xz); float f=1.-exp(-pow(dist*.00105,2.));
    col=mix(col,uFog,f); gl_FragColor=vec4(col,1.); }` }));
sea.position.y = SEA_Y; scene.add(sea);

/* 浮岚 */
const mists = [];
{
  const rd = rng(5);
  for (let i = 0; i < 90; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: texMist, color: 0x52709a, transparent: true, opacity: 0.07 + rd() * 0.13, depthWrite: false, fog: true }));
    const d = i < 24 ? 62 + rd() * 60 : 130 + rd() * 800, a = rd() * 6.283;
    const w = (i < 24 ? 70 : 160) + rd() * (d * 0.45);
    s.scale.set(w, w * (0.22 + rd() * 0.2), 1);
    const y = SEA_Y + 10 + rd() * (i % 5 === 0 ? 120 : 45);
    s.userData = { d, a, y, sp: (rd() - 0.3) * 0.004, ph: rd() * 9 }; scene.add(s); mists.push(s);
  }
}

/* ───────── 太极台 ───────── */
function sCurve(u) { // 0..1 沿 S 线
  const r = R / 2;
  if (u < 0.5) { const a = Math.PI * (1 - u * 2); return [-r + r * Math.cos(a), r * Math.sin(a)]; }
  const a = Math.PI * (u * 2 - 1); return [r - r * Math.cos(a), -r * Math.sin(a)];
}
function taichiTextures() {
  const S = 2048, c = document.createElement('canvas'), b = document.createElement('canvas'); c.width = c.height = b.width = b.height = S;
  const g = c.getContext('2d'), gb = b.getContext('2d'); const img = g.createImageData(S, S), d = img.data, im2 = gb.createImageData(S, S), e = im2.data;
  const r2 = R / 2;
  for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
    const x = (2 * px / S - 1) * R, z = (2 * py / S - 1) * R, dist = Math.hypot(x, z);
    const dl = Math.hypot(x + r2, z), dr = Math.hypot(x - r2, z);
    let near = z > 0; if (dr < r2) near = true; if (dl < r2) near = false;
    let dS = 1e9; if (z >= -0.3) dS = Math.min(dS, Math.abs(dl - r2)); if (z <= 0.3) dS = Math.min(dS, Math.abs(dr - r2));
    // 石板分缝
    const ringW = 2.6, k = Math.floor(dist / ringW), n = Math.max(6, Math.round((k + 0.5) * ringW * 6.283 / 3.4));
    const ang = (Math.atan2(z, x) / 6.283 + 1 + k * 0.137) % 1, sl = Math.floor(ang * n), fa = ang * n - sl;
    const jr = Math.min(dist - k * ringW, (k + 1) * ringW - dist), ja = Math.min(fa, 1 - fa) * (dist * 6.283 / n);
    const joint = Math.min(jr, ja) < 0.035;
    const tint = 0.9 + 0.2 * h3(k, sl, 7);
    const n1 = fbm(x * 0.35, z * 0.35, 1.5, 4), n2 = fbm(x * 0.07, z * 0.07, 8.2, 3), gr = h3(px, py, 2);
    let col, hgt = 0.6 + (n1 - 0.5) * 0.25;
    if (near) { const k2 = tint * (0.7 + 0.5 * n1) * (0.75 + 0.5 * n2); col = [30 * k2 + gr * 8, 42 * k2 + gr * 8, 60 * k2 + gr * 9]; if (n1 > 0.62) { const v = (n1 - 0.62) * 260; col[0] += v * 0.5; col[1] += v * 0.7; col[2] += v; } }
    else { const k2 = tint * (0.74 + 0.42 * n1) * (0.82 + 0.34 * n2); col = [196 * k2 + gr * 10, 200 * k2 + gr * 10, 196 * k2 + gr * 10]; }
    if (joint) { col = col.map(v => v * 0.45); hgt -= 0.35; }
    // 外圈二十八宿刻带
    if (dist > R - 2.6) {
      const t = (0.8 + 0.3 * n1); col = [92 * t, 100 * t, 108 * t]; hgt = 0.62 + (n1 - 0.5) * 0.2;
      const aa = (Math.atan2(z, x) / 6.283 + 1) % 1; const f28 = aa * 28 - Math.floor(aa * 28), f365 = aa * 364 - Math.floor(aa * 364);
      const arcW = dist * 6.283;
      if (Math.min(f28, 1 - f28) * arcW / 28 < 0.07 && dist < R - 0.5) { col = [176, 132, 62]; hgt = 0.75; }
      else if (Math.min(f365, 1 - f365) * arcW / 364 < 0.03 && dist > R - 1.25 && dist < R - 0.6) { col = [150, 116, 60]; hgt = 0.7; }
      if (Math.abs(dist - (R - 2.6)) < 0.09 || Math.abs(dist - (R - 0.5)) < 0.07) { col = [182, 138, 66]; hgt = 0.78; }
    } else {
      if (dS < 0.42) { col = [8, 14, 30]; hgt = 0.12; } else if (dS < 0.56) { col = [178, 134, 62]; hgt = 0.8; }
      for (const [cx, light] of [[r2, true], [-r2, false]]) {
        const de = Math.hypot(x - cx, z);
        if (de < 1.9) { const j = 0.8 + 0.4 * fbm(x * 1.2, z * 1.2, cx, 3); col = light ? [176 * j, 214 * j, 196 * j] : [26 * j, 58 * j, 52 * j]; hgt = 0.72; const ra = de % 0.62; if (ra < 0.05) { col = col.map(v => v * 0.6); hgt = 0.5; } }
        else if (de < 2.12) { col = [182, 138, 66]; hgt = 0.82; }
      }
    }
    const i = (py * S + px) * 4; d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = 255;
    const hv = Math.max(0, Math.min(255, hgt * 255)); e[i] = e[i + 1] = e[i + 2] = hv; e[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); gb.putImageData(im2, 0, 0);
  // 刻在石面上的星图
  const rd = rng(28), pts = []; const P = (x, z) => [(x / R + 1) * S / 2, (z / R + 1) * S / 2];
  for (let i = 0; i < 150; i++) { const a = rd() * 6.283, q = Math.sqrt(rd()) * (R - 3.4); pts.push([Math.cos(a) * q, Math.sin(a) * q, rd()]); }
  g.lineWidth = 1.6;
  for (let i = 0; i < pts.length; i++) { let bj = -1, bd = 9; for (let j = i + 1; j < pts.length; j++) { const q = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]); if (q < bd) { bd = q; bj = j; } }
    if (bj > 0 && bd < 3.2) { g.strokeStyle = 'rgba(190,150,80,.55)'; g.beginPath(); g.moveTo(...P(pts[i][0], pts[i][1])); g.lineTo(...P(pts[bj][0], pts[bj][1])); g.stroke(); } }
  for (const p of pts) { g.fillStyle = 'rgba(214,170,90,.95)'; g.beginPath(); g.arc(...P(p[0], p[1]), 2.2 + p[2] * 4.2, 0, 6.283); g.fill(); }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const bump = new THREE.CanvasTexture(b); bump.anisotropy = 8; return { map, bump };
}
const tc = taichiTextures();
const deck = new THREE.Mesh(new THREE.CircleGeometry(R, 160).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tc.map, bumpMap: tc.bump, bumpScale: 1.4, roughness: 0.5, metalness: 0.08 }));
deck.receiveShadow = true; scene.add(deck); focusables.push(deck);
{
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(R, R + 0.5, -TER_Y, 160, 1, true), M.stone.clone()); drum.material.map = texStone.clone(); drum.material.map.repeat.set(40, 1); drum.material.map.needsUpdate = true;
  drum.position.y = TER_Y / 2; shadow(drum); scene.add(drum);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R + 0.05, 0.16, 8, 200).rotateX(Math.PI / 2), M.bronze); rim.position.y = 0.02; scene.add(rim);
  const texT = texStone.clone(); texT.repeat.set(16, 16); texT.needsUpdate = true;
  const ter = new THREE.Mesh(new THREE.RingGeometry(R, TER, 160, 3).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: texT, color: 0x5d6976, roughness: 0.9 }));
  ter.position.y = TER_Y; ter.receiveShadow = true; scene.add(ter); focusables.push(ter);
  // 四向踏步
  const stepG = new THREE.BoxGeometry(7, 0.42, 0.62);
  for (let q = 0; q < 4; q++) { const a = q * Math.PI / 2 + Math.PI / 4; for (let s = 0; s < 6; s++) { const m = new THREE.Mesh(stepG, M.stone); const rr = R + 0.2 + s * 0.6; m.position.set(Math.cos(a) * rr, -0.21 - s * 0.4, Math.sin(a) * rr); m.rotation.y = -a + Math.PI / 2; shadow(m); scene.add(m); } }
  // 外栏
  const postG = new THREE.BoxGeometry(0.3, 1.25, 0.3), capG = new THREE.SphereGeometry(0.2, 10, 8);
  const nP = 118, posts = new THREE.InstancedMesh(postG, M.stone, nP), caps = new THREE.InstancedMesh(capG, M.stone, nP), o = new THREE.Object3D(); let c = 0;
  for (let i = 0; i < nP; i++) { const a = i / nP * 6.283; if (Math.abs(a - Math.PI) < 0.075) continue; o.position.set(Math.cos(a) * (TER - 0.6), TER_Y + 0.62, Math.sin(a) * (TER - 0.6)); o.rotation.y = -a; o.updateMatrix(); posts.setMatrixAt(c, o.matrix); o.position.y += 0.72; o.updateMatrix(); caps.setMatrixAt(c, o.matrix); c++; }
  posts.count = caps.count = c; shadow(posts); shadow(caps); scene.add(posts, caps);
  for (const [y, t] of [[1.05, 0.085], [0.55, 0.06]]) { const rail = new THREE.Mesh(new THREE.TorusGeometry(TER - 0.6, t, 6, 220, 6.283 - 0.17).rotateX(Math.PI / 2), M.stone); rail.rotation.y = Math.PI - 0.085 + 0; rail.position.y = TER_Y + y; rail.castShadow = true; scene.add(rail); }
}

/* 星河：沿 S 线流动 */
const riverPts = (() => {
  const N = 1400, pos = new Float32Array(N * 3), seed = new Float32Array(N * 4); const rd = rng(12);
  for (let i = 0; i < N; i++) { seed[i * 4] = rd(); seed[i * 4 + 1] = (rd() - 0.5) * (rd() < 0.75 ? 0.7 : 2.4); seed[i * 4 + 2] = rd(); seed[i * 4 + 3] = 0.4 + rd(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime, uPx: { value: 1 } },
    vertexShader: `attribute vec4 aSeed; uniform float uTime,uPx; varying float vA; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv;
      float tw=.55+.45*sin(uTime*(2.+aSeed.z*4.)+aSeed.x*60.); vA=tw; gl_PointSize=max(1.2,(.10+.16*aSeed.w)*uPx/-mv.z); }`,
    fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-.5); float a=smoothstep(.5,.0,d); gl_FragColor=vec4(vec3(.62,.8,1.)*1.8,a*a*vA); }` });
  const p = new THREE.Points(g, m); p.frustumCulled = false; scene.add(p); return { p, pos, seed, N };
})();
{ // 河床微光
  const pts = [], uv = [], idx = [], n = 200;
  for (let i = 0; i <= n; i++) { const u = i / n, [x, z] = sCurve(u), [x2, z2] = sCurve(Math.min(1, u + 0.002)), [x1, z1] = sCurve(Math.max(0, u - 0.002)); let tx = x2 - x1, tz = z2 - z1; const l = Math.hypot(tx, tz); tx /= l; tz /= l; pts.push(x - tz * 0.4, 0.03, z + tx * 0.4, x + tz * 0.4, 0.03, z - tx * 0.4); uv.push(u, 0, u, 1); if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  scene.add(new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; uniform float uTime; ${GLSL_NOISE} void main(){ float e=smoothstep(0.,.35,vUv.y)*smoothstep(1.,.65,vUv.y); float n=fbm(vec3(vUv.x*60.-uTime*.5,vUv.y*3.,uTime*.2)); float g=smoothstep(.45,.8,n);
      float ends=smoothstep(0.,.02,vUv.x)*smoothstep(1.,.98,vUv.x); gl_FragColor=vec4(vec3(.2,.42,.95)*(.35+g*1.6),e*ends*(.5+g*.5)); }` })));
}

/* ───────── 器物 ───────── */
const props = new THREE.Group(); scene.add(props);
const anim = []; // 每帧调用的小动画
const smokeAt = [];
function ringBand(r, w, t, seg = 128) { return new THREE.LatheGeometry([new THREE.Vector2(r - w, -t), new THREE.Vector2(r + w, -t), new THREE.Vector2(r + w, t), new THREE.Vector2(r - w, t), new THREE.Vector2(r - w, -t)], seg); }
function roof(rEave, h, sides, lift = 0.5) { const p = []; for (let i = 0; i <= 14; i++) { const t = i / 14; p.push(new THREE.Vector2(Math.max(0.02, rEave * (1 - t)), h * Math.pow(t, 1.75) + lift * Math.pow(1 - t, 5))); } const g = new THREE.LatheGeometry(p, sides); return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x24343c, roughness: 0.5, metalness: 0.2, flatShading: true, side: THREE.DoubleSide })); }
const flames = [];
function flame(parent, x, y, z, s = 1, light = 0) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: texGlow, color: 0xffb060, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sp.position.set(x, y, z); sp.scale.setScalar(s); parent.add(sp); const f = { sp, s, ph: Math.random() * 9, li: null, base: light };
  if (light) { f.li = new THREE.PointLight(0xff9440, light, 60, 1.8); f.li.position.set(x, y, z); parent.add(f.li); } flames.push(f); return f;
}

// 浑仪：全场主体，立在北侧高台上
{
  const g = new THREE.Group(); g.position.set(0, TER_Y, -37.5); props.add(g);
  const dais = new THREE.Mesh(new THREE.CylinderGeometry(7.4, 8.2, 1.5, 8), M.stone); dais.position.y = 0.75; g.add(dais);
  const d2 = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.8, 0.7, 8), M.stoneDark); d2.position.y = 1.85; g.add(d2);
  for (let s = 0; s < 4; s++) { const st = new THREE.Mesh(new THREE.BoxGeometry(5, 0.38, 0.7), M.stone); st.position.set(0, 0.19 + s * 0.375, 8.9 - s * 0.6); g.add(st); }
  const CY = 8.0, cx = new THREE.Group(); cx.position.y = CY; g.add(cx);
  // 四根龙柱（弯柱）托起地平环
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; const cv = new THREE.CatmullRomCurve3([new THREE.Vector3(Math.cos(a) * 2.2, 2.2, Math.sin(a) * 2.2), new THREE.Vector3(Math.cos(a) * 3.3, 4.2, Math.sin(a) * 3.3), new THREE.Vector3(Math.cos(a + 0.35) * 3.9, 6.2, Math.sin(a + 0.35) * 3.9), new THREE.Vector3(Math.cos(a) * 4.5, CY - 0.1, Math.sin(a) * 4.5)]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(cv, 30, 0.2, 10), M.bronzeOld));
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 10), M.bronzeOld); foot.position.set(Math.cos(a) * 2.2, 2.35, Math.sin(a) * 2.2); g.add(foot); }
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.5, 3.4, 12), M.bronzeOld); core.position.y = 3.9; g.add(core);
  const base = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.3, 0.7), M.bronzeOld), base2 = base.clone(); base.position.y = base2.position.y = 2.35; base2.rotation.y = Math.PI / 2; g.add(base, base2);
  // 外层：地平环、子午双环、赤道环（固定）
  cx.add(new THREE.Mesh(ringBand(4.6, 0.2, 0.09), M.bronze));
  const tilt = THREE.MathUtils.degToRad(50);
  for (const off of [-0.14, 0.14]) { const m = new THREE.Mesh(ringBand(4.45, 0.13, 0.05), M.bronze); m.rotation.z = Math.PI / 2; m.position.x = off; cx.add(m); }
  const polar = new THREE.Group(); polar.rotation.x = -tilt; cx.add(polar); // polar 的 y 轴 = 极轴
  polar.add(new THREE.Mesh(ringBand(4.45, 0.17, 0.06), M.bronze));
  const axis = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 9.0, 8), M.gold); polar.add(axis);
  // 中层：三辰仪（赤道、黄道、二分二至环）绕极轴慢转
  const mid = new THREE.Group(); polar.add(mid);
  mid.add(new THREE.Mesh(ringBand(3.85, 0.14, 0.05), M.gold));
  const ecl = new THREE.Mesh(ringBand(3.85, 0.14, 0.05), M.gold); ecl.rotation.z = THREE.MathUtils.degToRad(23.5); mid.add(ecl);
  for (const ry of [0, Math.PI / 2]) { const m = new THREE.Mesh(ringBand(3.8, 0.1, 0.04), M.bronze); m.rotation.z = Math.PI / 2; m.rotation.y = ry; mid.add(m); }
  // 内层：四游仪与窥管
  const inner = new THREE.Group(); polar.add(inner);
  for (const off of [-0.1, 0.1]) { const m = new THREE.Mesh(ringBand(3.15, 0.1, 0.04), M.bronze); m.rotation.z = Math.PI / 2; m.position.x = off; inner.add(m); }
  const tube = new THREE.Group(); inner.add(tube);
  const tb = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 6.2, 10), M.gold); tube.add(tb);
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 16), new THREE.MeshStandardMaterial({ color: 0x9fd0ff, emissive: 0x4f9dff, emissiveIntensity: 2.4, roughness: 0.2 })); polar.add(orb);
  const ol = new THREE.PointLight(0x6fb0ff, 60, 30, 2); ol.position.y = CY; g.add(ol);
  anim.push(t => { mid.rotation.y = t * 0.11; inner.rotation.y = -t * 0.23; tube.rotation.x = Math.sin(t * 0.17) * 1.1 + 0.4; orb.material.emissiveIntensity = 2.2 + Math.sin(t * 1.3) * 0.5; ol.intensity = 55 + Math.sin(t * 1.3) * 12; });
  shadow(g); focusables.push(dais);
  // 两侧铜炉
  for (const sx of [-1, 1]) {
    const c = new THREE.Group(); c.position.set(sx * 11.5, 0, 4.5); g.add(c);
    const pl = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, 0.6, 6), M.stone); pl.position.y = 0.3; c.add(pl);
    const body = new THREE.Mesh(new THREE.LatheGeometry([[0.01, 0], [0.7, 0.05], [1.05, 0.5], [1.1, 1.0], [0.85, 1.4], [0.95, 1.55], [0.9, 1.6], [0.01, 1.6]].map(p => new THREE.Vector2(p[0], p[1])), 28), M.bronzeOld); body.position.y = 1.25; c.add(body);
    for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.5; const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.09, 0.8, 8), M.bronzeOld); leg.position.set(Math.cos(a) * 0.72, 0.95, Math.sin(a) * 0.72); c.add(leg); }
    const lid = roof(1.05, 0.9, 6, 0.1); lid.material = M.bronzeOld; lid.position.y = 3.0; c.add(lid);
    for (let i = 0; i < 6; i++) { const a = i * 1.047; const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.3, 6), M.bronzeOld); p.position.set(Math.cos(a) * 0.8, 2.92, Math.sin(a) * 0.8); c.add(p); }
    const em = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), M.lamp); em.position.y = 2.8; c.add(em);
    shadow(c); smokeAt.push(new THREE.Vector3(sx * 11.5, TER_Y + 3.4, -33));
  }
}

// 红亭：全场唯一的暖色主灯
{
  const g = new THREE.Group(); g.position.set(34.5, TER_Y, -13); g.rotation.y = 0.4; props.add(g);
  const b = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.0, 0.8, 6), M.stone); b.position.y = 0.4; g.add(b); focusables.push(b);
  for (let i = 0; i < 6; i++) { const a = i * 1.0472 + 0.5236; const c = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 4.6, 12), M.red); c.position.set(Math.cos(a) * 4.2, 3.1, Math.sin(a) * 4.2); g.add(c);
    const a2 = a + 1.0472, bm = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.42, 0.22), M.red); bm.position.set((Math.cos(a) + Math.cos(a2)) * 2.1, 5.05, (Math.sin(a) + Math.sin(a2)) * 2.1); bm.rotation.y = -(a + a2) / 2 + Math.PI / 2; g.add(bm);
    const lo = bm.clone(); lo.scale.set(1, 0.5, 1); lo.position.y = 1.35; g.add(lo); }
  const r1 = roof(7.0, 2.3, 6, 0.75); r1.position.y = 5.3; r1.rotation.y = 0.5236; g.add(r1);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.5, 1.1, 6), M.red); neck.position.y = 7.4; neck.rotation.y = 0.5236; g.add(neck);
  const r2 = roof(4.3, 2.6, 6, 0.55); r2.position.y = 7.9; r2.rotation.y = 0.5236; g.add(r2);
  const fin = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), M.gold); fin.position.y = 10.6; fin.scale.y = 1.6; g.add(fin);
  const lan = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 0.9, 8), M.lamp); lan.position.y = 4.0; g.add(lan);
  const tb = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.16, 20), M.stoneDark); tb.position.y = 1.7; g.add(tb); const tl = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 0.9, 10), M.stoneDark); tl.position.y = 1.2; g.add(tl);
  shadow(g); lan.castShadow = false;
  const f = flame(g, 0, 4.0, 0, 5.5, 520); f.li.castShadow = true; f.li.shadow.mapSize.set(1024, 1024); f.li.shadow.bias = -0.002;
  anim.push(t => { lan.rotation.z = Math.sin(t * 0.9) * 0.05; lan.rotation.x = Math.cos(t * 0.7) * 0.04; });
}
// 牌楼与石桥（西侧）
{
  const g = new THREE.Group(); g.position.set(-45.6, TER_Y, 0); g.rotation.y = Math.PI / 2; props.add(g);
  for (const x of [-4.6, -1.7, 1.7, 4.6]) { const h = Math.abs(x) < 2 ? 7.4 : 5.6; const c = new THREE.Mesh(new THREE.BoxGeometry(0.5, h, 0.5), M.stone); c.position.set(x, h / 2, 0); g.add(c); const dr = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.0, 1.5), M.stoneDark); dr.position.set(x, 0.5, 0); g.add(dr); }
  for (const [x, y, w] of [[0, 6.3, 3.9], [-3.15, 4.6, 3.4], [3.15, 4.6, 3.4], [0, 5.3, 3.9]]) { const bm = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, 0.4), M.red); bm.position.set(x, y, 0); g.add(bm); }
  for (const [x, y, s] of [[0, 7.2, 1], [-3.15, 5.4, 0.78], [3.15, 5.4, 0.78]]) { const rf = roof(1.7, 1.0, 4, 0.3); rf.rotation.y = Math.PI / 4; rf.scale.set(1.75 * s, s, 0.8 * s); rf.position.set(x, y, 0); g.add(rf); }
  shadow(g);
  // 石桥：拱到西边小峰
  const A = new THREE.Vector3(-46.5, TER_Y, 0), B = new THREE.Vector3(-91, -9, 8), n = 30, dir = B.clone().sub(A), yaw = Math.atan2(dir.x, dir.z);
  const slab = new THREE.BoxGeometry(3.4, 0.5, 1.75), rl = new THREE.BoxGeometry(0.16, 0.9, 1.75);
  for (let i = 0; i < n; i++) { const s = (i + 0.5) / n, p = A.clone().lerp(B, s); p.y += Math.sin(s * Math.PI) * 4.2 - 0.25; const sl = Math.atan2((B.y - A.y) / n + Math.cos(s * Math.PI) * 4.2 * Math.PI / n, dir.length() / n);
    const m = new THREE.Mesh(slab, M.stone); m.position.copy(p); m.rotation.set(0, yaw, 0); m.rotateX(-sl); shadow(m); scene.add(m);
    for (const sx of [-1.6, 1.6]) { const r = new THREE.Mesh(rl, M.stoneDark); r.position.set(sx, 0.65, 0); m.add(r); r.castShadow = true; } }
  // 小峰上的塔
  const pg = new THREE.Group(); pg.position.set(-104, -9, 10); scene.add(pg);
  let y = 0; for (let k = 0; k < 5; k++) { const w = 3.6 - k * 0.5, hh = 2.5 - k * 0.2; const body = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.92, w, hh, 6), M.red); body.position.y = y + hh / 2; pg.add(body);
    const win = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.95, w * 0.98, hh * 0.3, 6), M.lamp); win.position.y = y + hh * 0.5; pg.add(win);
    const rf = roof(w * 1.75, 1.2, 6, 0.4); rf.position.y = y + hh; pg.add(rf); y += hh + 0.75; }
  const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.22, 3, 8), M.gold); sp.position.y = y + 1.2; pg.add(sp); shadow(pg);
  flame(pg, 0, 6, 0, 16, 0);
}
// 石灯
{
  const rd = rng(31);
  for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283 + 0.26; if (Math.abs(Math.cos(a) + 1) < 0.08) continue; const rr = TER - 2.6;
    const g = new THREE.Group(); g.position.set(Math.cos(a) * rr, TER_Y, Math.sin(a) * rr); g.rotation.y = -a; props.add(g);
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.55, 0.4, 6), M.stone); p1.position.y = 0.2; g.add(p1);
    const p2 = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 1.5, 8), M.stone); p2.position.y = 1.1; g.add(p2);
    const p3 = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.3, 0.3, 6), M.stone); p3.position.y = 1.95; g.add(p3);
    const box = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.6, 6), M.lamp); box.position.y = 2.4; g.add(box);
    const rf = roof(0.85, 0.55, 6, 0.14); rf.material = M.stoneDark; rf.position.y = 2.7; g.add(rf); shadow(g); box.castShadow = false;
    flame(g, 0, 2.4, 0, 2.6, i % 3 === 0 ? 55 : 0); }
}
// 圭表（东南）
{
  const g = new THREE.Group(); g.position.set(27, TER_Y, 27); g.rotation.y = -0.78; props.add(g);
  const bed = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 12), M.stone); bed.position.set(0, 0.28, 0); g.add(bed);
  const ch = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 11.4), M.bronzeOld); ch.position.set(0, 0.58, 0); g.add(ch);
  const pil = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.6, 0.45), M.bronze); pil.position.set(0, 3.3, -5.6); g.add(pil);
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.3, 0.5), M.gold); top.position.set(0, 6.2, -5.6); g.add(top); shadow(g);
}
// 铜壶滴漏（西南）：四级壶，水一滴滴往下走
const drops = [];
{
  const g = new THREE.Group(); g.position.set(-27, TER_Y, 27); g.rotation.y = 0.78; props.add(g);
  const pot = () => new THREE.Mesh(new THREE.LatheGeometry([[0.01, 0], [0.55, 0], [0.8, 0.5], [0.85, 1.0], [0.7, 1.25], [0.78, 1.32], [0.62, 1.32], [0.6, 1.2]].map(p => new THREE.Vector2(p[0], p[1])), 24), M.bronze);
  for (let k = 0; k < 4; k++) { const hgt = 3.6 - k * 1.2; const st = new THREE.Mesh(new THREE.BoxGeometry(2.2, hgt + 0.01, 2.2), M.stone); st.position.set(0, hgt / 2, -3.3 + k * 2.2); g.add(st);
    const p = pot(); p.position.set(0, hgt, -3.3 + k * 2.2); g.add(p);
    const w = new THREE.Mesh(new THREE.CircleGeometry(0.6, 20).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x29506a, roughness: 0.08, metalness: 0.6 })); w.position.set(0, hgt + 1.22, -3.3 + k * 2.2); g.add(w);
    if (k < 3) for (let j = 0; j < 2; j++) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshStandardMaterial({ color: 0xbfe4ff, emissive: 0x6fb8ff, emissiveIntensity: 2, roughness: 0.1 })); g.add(d); drops.push({ d, x: 0, z: -3.3 + k * 2.2 + 0.95, y0: hgt + 1.05, y1: hgt - 1.2 + 1.24, ph: k * 0.37 + j * 0.5, w }); } }
  shadow(g);
}

/* ───────── 树 ───────── */
const padGeo = (() => { const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = fbm(x * 2.2, y * 2.2, z * 2.2, 3); const k = 0.78 + n * 0.5; p.setXYZ(i, x * k, y * (y < 0 ? 0.35 : 1) * k, z * k); const l = 0.45 + 0.75 * sstep(-0.3, 0.8, y) * (0.7 + 0.6 * n); c[i * 3] = 0.035 * l; c[i * 3 + 1] = 0.115 * l; c[i * 3 + 2] = 0.075 * l; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.computeVertexNormals(); return g; })();
const padMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: false });
const sway = [];
function makePine(seed, s = 1, detail = 5) {
  const rd = rng(seed * 991 + 3), g = new THREE.Group(), l = (rd() - 0.5) * 2.6, l2 = (rd() - 0.5) * 2;
  const cv = new THREE.CatmullRomCurve3([new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(l * 0.25, 1.5, l2 * 0.2), new THREE.Vector3(l * 0.8, 3.0, l2 * 0.5), new THREE.Vector3(l * 0.9, 4.4, l2 * 0.2), new THREE.Vector3(l * 1.5, 5.6, l2 * 0.6)]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(cv, 24, 0.2, 8), M.bark)); const lo = new THREE.CatmullRomCurve3(cv.getPoints(12).slice(0, 6)); g.add(new THREE.Mesh(new THREE.TubeGeometry(lo, 10, 0.31, 8), M.bark));
  const tiers = 6;
  for (let k = 0; k < tiers; k++) { const t = 0.42 + k * 0.105, pt = cv.getPoint(Math.min(1, t)), a = k * 2.4 + rd() * 6, len = (2.9 - k * 0.3) * (0.8 + rd() * 0.5);
    const end = pt.clone().add(new THREE.Vector3(Math.cos(a) * len, 0.25 + rd() * 0.3, Math.sin(a) * len)), mid = pt.clone().lerp(end, 0.5); mid.y += 0.5;
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(pt, mid, end), 8, 0.075, 6), M.bark));
    const tier = new THREE.Group(); tier.position.copy(end); g.add(tier); sway.push({ o: tier, ph: rd() * 9, amp: 0.05 });
    for (let j = 0; j < detail; j++) { const m = new THREE.Mesh(padGeo, padMat), q = j === 0 ? 0 : 1; m.position.set((rd() - 0.5) * 2.2 * q - Math.cos(a) * 0.7 * q, (rd() - 0.3) * 0.3, (rd() - 0.5) * 2.2 * q - Math.sin(a) * 0.7 * q); const sc = (j === 0 ? 1.5 : 0.8 + rd() * 0.7) * (1 - k * 0.07); m.scale.set(sc, 0.2 + rd() * 0.1, sc * (0.75 + rd() * 0.4)); m.rotation.y = rd() * 6; tier.add(m); } }
  const cr = new THREE.Mesh(padGeo, padMat), e = cv.getPoint(1); cr.position.copy(e); cr.scale.set(1.4, 0.3, 1.2); g.add(cr);
  g.scale.setScalar(s); shadow(g); sway.push({ o: g, ph: rd() * 9, amp: 0.012, whole: true }); return g;
}
const leafGeo = (() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.5, 0.12, 0.35, 0, 0, 1, -0.5, 0.12, 0.35], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals(); return g; })();
const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, side: THREE.DoubleSide, emissive: 0x551006, emissiveIntensity: 0.55 });
leafMat.onBeforeCompile = sh => { sh.uniforms.uTime = uTime; sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
 #ifdef USE_INSTANCING
 float ph=instanceMatrix[3].x*1.3+instanceMatrix[3].z*1.7+instanceMatrix[3].y; transformed.y+=sin(uTime*1.7+ph)*.35*position.z; transformed.x+=cos(uTime*1.3+ph)*.25*position.z;
 #endif`); };
const LEAF_COL = [0xa81f14, 0xc8361a, 0xdd5a1c, 0xe98a2a, 0x8a1810].map(c => new THREE.Color(c));
function makeMaple(seed, s = 1) {
  const rd = rng(seed * 733 + 1), g = new THREE.Group(), blobs = [];
  const tr = new THREE.CatmullRomCurve3([new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0.25, 1.4, 0.1), new THREE.Vector3(-0.1, 2.6, -0.1), new THREE.Vector3(0.2, 3.6, 0.1)]); g.add(new THREE.Mesh(new THREE.TubeGeometry(tr, 14, 0.26, 8), M.bark));
  for (let k = 0; k < 7; k++) { const a = k * 0.9 + rd() * 0.6, st = tr.getPoint(0.5 + rd() * 0.5), len = 2.2 + rd() * 1.8, end = st.clone().add(new THREE.Vector3(Math.cos(a) * len, 1.2 + rd() * 2.2, Math.sin(a) * len)), mid = st.clone().lerp(end, 0.5); mid.y += 0.6;
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(st, mid, end), 8, 0.09, 6), M.bark)); blobs.push([end, 1.5 + rd() * 0.8], [mid, 1.1 + rd() * 0.5]); }
  blobs.push([new THREE.Vector3(0.2, 5.6, 0), 2.0]);
  const N = 2600, im = new THREE.InstancedMesh(leafGeo, leafMat, N), o = new THREE.Object3D();
  for (let i = 0; i < N; i++) { const [c, r] = blobs[Math.floor(rd() * blobs.length)]; const u = rd() * 6.283, v = Math.acos(2 * rd() - 1), q = Math.cbrt(rd()) * r;
    o.position.set(c.x + Math.sin(v) * Math.cos(u) * q, c.y + Math.cos(v) * q * 0.6, c.z + Math.sin(v) * Math.sin(u) * q); o.rotation.set((rd() - 0.5) * 1.4, rd() * 6.283, (rd() - 0.5) * 1.4); o.scale.setScalar(0.3 + rd() * 0.28); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
    im.setColorAt(i, LEAF_COL[Math.floor(rd() * LEAF_COL.length)].clone().multiplyScalar(0.7 + rd() * 0.6)); }
  g.add(im); g.scale.setScalar(s); shadow(g); return g;
}
{
  const put = (o, x, z, y = TER_Y, ry = 0) => { o.position.set(x, y, z); o.rotation.y = ry; scene.add(o); return o; };
  put(makeMaple(1, 1.5), 40.5, -3.5); put(makeMaple(2, 1.05), 26.5, -29);
  put(makePine(1, 1.7), -31, -27, TER_Y, 1); put(makePine(2, 1.3), -37, -20, TER_Y, 2); put(makePine(3, 1.5), 40, 16, TER_Y, 3);
  put(makePine(4, 1.25), -40, 17, TER_Y, 4); put(makePine(5, 1.1), 12, 43, TER_Y, 5); put(makePine(6, 1.35), -14, 42.5, TER_Y, 0.5);
  put(makePine(7, 1.2), -17, -41.5, TER_Y, 2.2); put(makePine(8, 1.0), 19, -41, TER_Y, 0.2);
  put(makePine(9, 1.5), -112, 4, -9, 1); put(makePine(10, 1.1), -99, 19, -9, 2);
  // 邻峰顶上的松：向下打一条线找落脚点
  scene.updateMatrixWorld(true); const rc = new THREE.Raycaster(), rd = rng(404);
  peaks.filter(p => p.userData.r > 7.5 && Math.hypot(p.userData.x, p.userData.z) < 560 && p !== sidePeak).slice(1, 18).forEach((pk, i) => { const u = pk.userData; for (let j = 0; j < 2; j++) { const a = rd() * 6.283, q = u.r * 0.45 * rd(); const x = u.x + Math.cos(a) * q, z = u.z + Math.sin(a) * q; rc.set(new THREE.Vector3(x, u.topY + 80, z), new THREE.Vector3(0, -1, 0)); const hit = rc.intersectObject(pk)[0]; if (hit) put(makePine(20 + i * 3 + j, 1.6 + rd() * 1.6, 2), x, z, hit.point.y - 0.3, rd() * 6); } });
}
// 落叶
const fall = (() => { const N = 46, im = new THREE.InstancedMesh(leafGeo, leafMat, N), rd = rng(8), L = [];
  for (let i = 0; i < N; i++) { const big = i % 3 !== 0; L.push({ x: (big ? 40.5 : 26.5) + (rd() - 0.5) * 9, z: (big ? -3.5 : -29) + (rd() - 0.5) * 9, h: 4 + rd() * 6, ph: rd(), sp: 0.035 + rd() * 0.03, dx: -3 - rd() * 7, dz: 1 + rd() * 5, r: rd() * 6, sc: 0.32 + rd() * 0.2 }); im.setColorAt(i, LEAF_COL[i % 5]); }
  im.frustumCulled = false; scene.add(im); return { im, L, o: new THREE.Object3D() }; })();

/* ───────── 青烟 ───────── */
smokeAt.push(new THREE.Vector3(34.5, TER_Y + 2.0, -13));
const smoke = (() => { const per = 44, N = smokeAt.length * per, pos = new Float32Array(N * 3), sd = new Float32Array(N); const rd = rng(3);
  smokeAt.forEach((p, k) => { for (let i = 0; i < per; i++) { const j = k * per + i; pos[j * 3] = p.x; pos[j * 3 + 1] = p.y; pos[j * 3 + 2] = p.z; sd[j] = (i + rd()) / per; } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime, uPx: { value: 1 } },
    vertexShader: `attribute float aSeed; uniform float uTime,uPx; varying float vA; void main(){ float life=fract(uTime*.055+aSeed); vec3 p=position; float w=life*life;
      p.y+=life*11.; p.x+=sin(uTime*.5+aSeed*31.+life*6.)*.7*life+2.6*w; p.z+=cos(uTime*.4+aSeed*17.+life*5.)*.7*life+1.1*w;
      vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; gl_PointSize=(.35+3.4*life)*uPx/-mv.z; vA=smoothstep(0.,.06,life)*pow(1.-life,1.4)*.2; }`,
    fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-.5); float a=smoothstep(.5,.05,d); gl_FragColor=vec4(.62,.72,.86,a*vA); }` });
  const p = new THREE.Points(g, m); p.frustumCulled = false; scene.add(p); return p; })();

/* ───────── 远景里的活物 ───────── */
// 瀑布：贴着一座近峰的崖面
{
  scene.updateMatrixWorld(true); const pk = peaks.filter(p => p.userData.r >= 8 && Math.hypot(p.userData.x, p.userData.z) < 230 && p !== sidePeak).slice(1).sort((a, b) => b.userData.topY - a.userData.topY)[1], u = pk.userData, rc = new THREE.Raycaster();
  const toC = new THREE.Vector3(-u.x, 0, -u.z).normalize(), side = new THREE.Vector3(-toC.z, 0, toC.x), pts = [], uv = [], idx = []; let n = 0; const top = u.topY - 14, bot = SEA_Y + 6, W = 3.2;
  for (let i = 0; i <= 40; i++) { const y = top + (bot - top) * i / 40; rc.set(new THREE.Vector3(u.x, y, u.z).addScaledVector(toC, 200), toC.clone().negate()); const h = rc.intersectObject(pk)[0]; if (!h) continue; const p = h.point.addScaledVector(toC, 1.4);
    pts.push(p.x - side.x * W, p.y, p.z - side.z * W, p.x + side.x * W, p.y, p.z + side.z * W); uv.push(0, i / 40, 1, i / 40); if (n > 0) { const a = (n - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } n++; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  scene.add(new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv; uniform float uTime; ${GLSL_NOISE} void main(){ float n=noise(vec3(vUv.x*16.,vUv.y*26.-uTime*2.2,1.))*.6+noise(vec3(vUv.x*40.,vUv.y*60.-uTime*3.4,7.))*.4;
      float e=smoothstep(0.,.3,vUv.x)*smoothstep(1.,.7,vUv.x)*smoothstep(0.,.04,vUv.y); float a=smoothstep(.3,.75,n)*e; gl_FragColor=vec4(vec3(.55,.7,.9)*(.6+n*.6),a*.8); }` })));
  const ms = new THREE.Sprite(new THREE.SpriteMaterial({ map: texMist, color: 0x7f9cc4, transparent: true, opacity: 0.4, depthWrite: false })); ms.position.set(u.x + toC.x * (u.r * 1.8), SEA_Y + 14, u.z + toC.z * (u.r * 1.8)); ms.scale.set(60, 26, 1); scene.add(ms);
}
// 飞鸟
const birds = (() => { const g = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color: 0x0b1420, side: THREE.DoubleSide }), wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.35, 1.9, 0, 0.1, 0, 0, 0.45], 3)); const L = [];
  for (let i = 0; i < 9; i++) { const b = new THREE.Group(), l = new THREE.Mesh(wg, mat), r = new THREE.Mesh(wg, mat); r.scale.x = -1; const body = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.3, 5).rotateX(Math.PI / 2), mat); b.add(l, r, body); const k = Math.ceil(i / 2), sd = i % 2 ? 1 : -1; b.position.set(sd * k * 3.2, (i % 3) * 0.7, -k * 3.6); g.add(b); L.push({ l, r, ph: i * 0.7 }); }
  scene.add(g); return { g, L }; })();
// 流星
const meteor = (() => { const t = softTex(256, (g, s) => { const gr = g.createLinearGradient(0, 0, s, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.85, 'rgba(190,220,255,.7)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); g.fillStyle = gr; g.fillRect(0, s * 0.47, s, s * 0.06); });
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0 })); sp.scale.set(420, 420, 1); scene.add(sp); return { sp, next: 6, t0: -1, a: new THREE.Vector3(), b: new THREE.Vector3() }; })();

/* ───────── 人物（暂为立绘，等真模型） ───────── */
const figs = new THREE.Group(); scene.add(figs);
{
  const ld = new THREE.TextureLoader(), list = [['f0', -13, 10, 4.6], ['f1', -4.5, 13.5, 4.0], ['f2', 4.5, 9, 4.4], ['f3', 14, 12.5, 4.2], ['f4', -14, -11, 3.3], ['f5', -4, -8.5, 4.5], ['f6', 5, -13, 4.7], ['f7', 13.5, -9.5, 5.2]];
  for (const [n, x, z, h] of list) ld.load(`./fig/${n}.png`, tx => { tx.colorSpace = THREE.SRGBColorSpace; const w = h * tx.image.width / tx.image.height;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0), new THREE.MeshStandardMaterial({ map: tx, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9, emissive: 0xffffff, emissiveMap: tx, emissiveIntensity: 0.32 }));
    m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tx, alphaTest: 0.45 }); m.castShadow = true; m.position.set(x, 0, z); m.userData.ph = x * 0.7; figs.add(m); });
}

/* ───────── 镜头 ───────── */
const HOME = { az: 0.0, pitch: 0.6, dist: 82, tx: 0, ty: 2, tz: -5 };
const cam = { ...HOME }, goal = { ...HOME }; let idle = 0, paused = false;
function placeCamera() { const cp = Math.cos(cam.pitch); camera.position.set(cam.tx + cam.dist * Math.sin(cam.az) * cp, cam.ty + cam.dist * Math.sin(cam.pitch), cam.tz + cam.dist * Math.cos(cam.az) * cp); camera.lookAt(cam.tx, cam.ty, cam.tz); }
{
  const ptr = new Map(); let pinch = 0;
  canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); idle = 0; });
  canvas.addEventListener('pointermove', e => { if (!ptr.has(e.pointerId)) return; const p = ptr.get(e.pointerId), dx = e.clientX - p[0], dy = e.clientY - p[1]; ptr.set(e.pointerId, [e.clientX, e.clientY]); idle = 0;
    if (ptr.size === 1) { goal.az -= dx * 0.0052; goal.pitch = Math.min(1.45, Math.max(0.05, goal.pitch + dy * 0.004)); }
    else if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) goal.dist = clampD(goal.dist * pinch / d); pinch = d; } });
  const up = e => { ptr.delete(e.pointerId); pinch = 0; }; canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  const clampD = d => Math.min(520, Math.max(9, d));
  canvas.addEventListener('wheel', e => { e.preventDefault(); goal.dist = clampD(goal.dist * Math.exp(e.deltaY * 0.0011)); idle = 0; }, { passive: false });
  const rc = new THREE.Raycaster();
  canvas.addEventListener('dblclick', e => { rc.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera); const h = rc.intersectObjects([...focusables, props, figs], true)[0]; if (h) { goal.tx = h.point.x; goal.ty = Math.max(1.5, h.point.y + 1.5); goal.tz = h.point.z; goal.dist = clampD(Math.min(goal.dist, 34)); } idle = 0; });
  addEventListener('keydown', e => { if (e.code === 'KeyR') Object.assign(goal, HOME, { az: Math.round(cam.az / 6.283) * 6.283 }); if (e.code === 'Space') { paused = !paused; e.preventDefault(); } if (e.code === 'KeyH') figs.visible = !figs.visible; idle = 0; });
}

/* ───────── 合成 ───────── */
const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt); composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.42, 0.75, 0.9); composer.addPass(bloom); composer.addPass(new OutputPass());
function resize() { renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  const px = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))); riverPts.p.material.uniforms.uPx.value = px; smoke.material.uniforms.uPx.value = px; }
addEventListener('resize', resize); resize();

/* ───────── 每一帧 ───────── */
let last = performance.now(), T = 0, frames = 0, fpsT = 0; const fpsEl = document.getElementById('fps'), v3 = new THREE.Vector3();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; if (!paused) T += dt; uTime.value = T; const t = T;
  idle += dt; if (idle > 5) goal.az += dt * 0.03;
  const k = 1 - Math.exp(-dt * 6); for (const key in cam) cam[key] += (goal[key] - cam[key]) * k; placeCamera(); sky.position.copy(camera.position);
  for (const f of anim) f(t);
  for (const f of flames) { const n = 0.82 + 0.12 * Math.sin(t * 9 + f.ph) + 0.08 * Math.sin(t * 23.7 + f.ph * 3) + 0.05 * Math.sin(t * 3.1 + f.ph); f.sp.scale.setScalar(f.s * n); if (f.li) f.li.intensity = f.base * n; }
  M.lamp.emissiveIntensity = 3.0 + 0.5 * Math.sin(t * 7.3) + 0.3 * Math.sin(t * 17.1);
  for (const s of sway) { if (s.whole) { s.o.rotation.z = Math.sin(t * 0.55 + s.ph) * s.amp; s.o.rotation.x = Math.cos(t * 0.43 + s.ph) * s.amp; } else { s.o.rotation.x = Math.sin(t * 0.9 + s.ph) * s.amp; s.o.rotation.z = Math.cos(t * 0.7 + s.ph) * s.amp; } }
  for (const m of mists) { const u = m.userData, a = u.a + t * u.sp; m.position.set(Math.cos(a) * u.d, u.y + Math.sin(t * 0.05 + u.ph) * 4, Math.sin(a) * u.d); }
  { const { pos, seed, N } = riverPts; for (let i = 0; i < N; i++) { const u = (seed[i * 4] + t * 0.012 * seed[i * 4 + 3]) % 1, [x, z] = sCurve(u), [x2, z2] = sCurve(Math.min(0.9999, u + 0.003)); let tx = x2 - x, tz = z2 - z; const l = Math.hypot(tx, tz) || 1; const o = seed[i * 4 + 1];
      pos[i * 3] = x - tz / l * o; pos[i * 3 + 2] = z + tx / l * o; pos[i * 3 + 1] = 0.1 + Math.abs(o) * 0.35 + 0.18 * Math.sin(t * 0.8 + seed[i * 4 + 2] * 30); } riverPts.p.geometry.attributes.position.needsUpdate = true; }
  for (const d of drops) { const q = (t * 0.45 + d.ph) % 1; const f = Math.min(1, q / 0.55); d.d.position.set(d.x, d.y0 + (d.y1 - d.y0) * f * f, d.z); d.d.visible = q < 0.55; }
  { const { im, L, o } = fall; L.forEach((l, i) => { const q = (t * l.sp + l.ph) % 1, f = Math.min(1, q / 0.6); const gy = (Math.hypot(l.x + l.dx * f, l.z + l.dz * f) < R ? 0.03 : TER_Y + 0.03);
      o.position.set(l.x + l.dx * f + Math.sin(t * 1.3 + i) * 0.6 * (1 - f), Math.max(gy, TER_Y + l.h * (1 - f) + (f < 1 ? Math.sin(t * 2 + i) * 0.2 : 0)), l.z + l.dz * f + Math.cos(t * 1.1 + i) * 0.6 * (1 - f));
      if (f < 1) o.rotation.set(t * 1.7 + i, t * 0.9 + l.r, t * 1.2); else o.rotation.set(0, l.r, 0); const fade = q > 0.92 ? (1 - q) / 0.08 : 1; o.scale.setScalar(l.sc * fade); o.updateMatrix(); im.setMatrixAt(i, o.matrix); }); im.instanceMatrix.needsUpdate = true; }
  { const a = t * 0.045 + 1, rr = 150 + Math.sin(t * 0.07) * 40; birds.g.position.set(Math.cos(a) * rr, 22 + Math.sin(t * 0.11) * 14, Math.sin(a) * rr); birds.g.rotation.y = -a + Math.PI; for (const b of birds.L) { const w = Math.sin(t * 5.2 + b.ph) * 0.55; b.l.rotation.z = w; b.r.rotation.z = -w; } }
  { const m = meteor; if (m.t0 < 0 && t > m.next) { m.t0 = t; const a = Math.random() * 6.283, e = 0.5 + Math.random() * 0.5; m.a.set(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)).multiplyScalar(3200); m.b.copy(m.a).add(new THREE.Vector3(Math.random() - 0.5, -0.45, Math.random() - 0.5).multiplyScalar(1500)); }
    if (m.t0 >= 0) { const q = (t - m.t0) / 0.9; if (q >= 1) { m.t0 = -1; m.next = t + 5 + Math.random() * 9; m.sp.material.opacity = 0; } else { m.sp.position.copy(camera.position).add(v3.copy(m.a).lerp(m.b, q)); const pa = v3.copy(m.a).add(camera.position).project(camera), ax = pa.x, ay = pa.y; const pb = v3.copy(m.b).add(camera.position).project(camera); m.sp.material.rotation = Math.atan2((pb.y - ay) / camera.aspect, pb.x - ax); m.sp.material.opacity = Math.sin(q * Math.PI) * 0.9; } } }
  figs.children.forEach(m => { m.rotation.y = Math.atan2(camera.position.x - m.position.x, camera.position.z - m.position.z); m.scale.y = 1 + Math.sin(t * 1.4 + m.userData.ph) * 0.012; m.position.y = Math.sin(t * 0.7 + m.userData.ph) * 0.03; });
  composer.render();
  frames++; fpsT += dt; if (fpsT > 1) { fpsEl.textContent = Math.round(frames / fpsT) + ' 帧'; frames = 0; fpsT = 0; }
  requestAnimationFrame(frame);
}
placeCamera(); requestAnimationFrame(t => { last = t; frame(t); const l = document.getElementById('load'); l.style.opacity = 0; setTimeout(() => l.remove(), 1300); });
window.__cam = { cam, goal, HOME };
