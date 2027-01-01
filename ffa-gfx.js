// Free for All Shooter: 3D-Grafik mit three.js (vendor/three.js). Liest den Spielstand (ffa-rules.js) und zeichnet ihn, ändert ihn nie.
// Sparsam für Handys: Licht, Schatten und dunkle Ecken der Map werden einmal beim Laden in die Eckpunkte gerechnet, danach kostet Licht nichts.
import * as T from './vendor/three.js';
import { SX, SY, SZ, SEA, MID, LOOK, B, ray } from './ffa-world.js';
import { eyeSmooth, weapon, WEAPONS, HEALS, dirOf } from './ffa-rules.js';
import { GUNS, figure, CHEST, HEAL_BOX, SHIPM } from './ffa-models.js';

T.ColorManagement.enabled = false;                 // Farben genau so wie angegeben, ohne Umrechnung
const SKY = 0x9FD3F5, SKY_TOP = 0x3E8EDB, SUN = (() => { const v = [.52, .74, .43], l = Math.hypot(...v); return v.map(c => c / l); })();
const rgb = c => [(c >> 16) / 255, (c >> 8 & 255) / 255, (c & 255) / 255];
const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const lit = n => .66 + .4 * Math.max(0, n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2]) - (n[1] < 0 ? .16 : 0) - (n[0] < 0 || n[2] < 0 ? .06 : 0);

// Quader-Liste → eine Geometrie mit Eckfarben
function boxes(list, k = 1) {
  const pos = [], col = [];
  for (const [x, y, z, w, h, d, c] of list) {
    const [r, g, b] = rgb(c);
    for (const n of FACES) {
      const s = Math.min(1.08, lit(n) + .06), u = n[0] ? [0, 0, 1] : [1, 0, 0], v = n[1] ? [0, 0, 1] : [0, 1, 0], q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, e]) => [0, 1, 2].map(i => n[i] + u[i] * a + v[i] * e));
      const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], flip = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0;
      for (const i of flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) { const p = q[i]; pos.push((x + p[0] * w / 2) * k, (y + p[1] * h / 2) * k, (z + p[2] * d / 2) * k); const g2 = n[1] ? 1 : .9 + .1 * (p[1] > 0); col.push(r * s * g2, g * s * g2, b * s * g2); }
    }
  }
  const G = new T.BufferGeometry(); G.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3)); G.setAttribute('color', new T.BufferAttribute(new Float32Array(col), 3)); G.computeBoundingSphere(); return G;
}

/* ---------- Map ---------- */
function shadeAt(W, x, y, z) { return ray(W, [x, y, z], SUN, 46) ? 0 : 1; }
// Ein Stück der Map (16 × 16 Säulen): nur sichtbare Seiten, mit dunklen Ecken (AO) und Sonnenschatten je Eckpunkt
function chunk(W, cx, cz) {
  const pos = [], col = [], mat = [], idx = []; let n = 0;
  const S = (x, y, z) => W.solid(x, y, z) ? 1 : 0;
  for (let y = 0; y < SY; y++) for (let z = cz; z < cz + 16; z++) for (let x = cx; x < cx + 16; x++) {
    const b = W.get(x, y, z); if (!b) continue; const [ct, cs, m] = LOOK[b], v0 = .94 + .1 * (((x * 73 ^ y * 151 ^ z * 97) & 15) / 15);
    for (const f of FACES) {
      if (y === 0 && f[1] < 0) continue;
      if (S(x + f[0], y + f[1], z + f[2])) continue;
      const edge = (x + f[0] < 0 || z + f[2] < 0 || x + f[0] >= SX || z + f[2] >= SZ); if (edge) continue;
      const ax = f[0] ? 0 : f[1] ? 1 : 2, u = (ax + 1) % 3, v = (ax + 2) % 3, c = rgb(f[1] > 0 ? ct : cs), base = [x + .5, y + .5, z + .5], q = [], lum = [];
      for (const [a, e] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = [0, 0, 0]; p[ax] = f[ax]; p[u] = a; p[v] = e;
        const N = [x + f[0], y + f[1], z + f[2]], A = [...N], E = [...N], C = [...N]; A[u] += a; E[v] += e; C[u] += a; C[v] += e;
        const s1 = S(...A), s2 = S(...E), s3 = s1 && s2 ? 1 : S(...C), ao = 1 - (s1 + s2 + s3) * .13;
        const sp = [0, 1, 2].map(i => base[i] + f[i] * .52); sp[u] += a * .42; sp[v] += e * .42;
        const facing = f[0] * SUN[0] + f[1] * SUN[1] + f[2] * SUN[2], sun = facing > 0 ? shadeAt(W, ...sp) : 1, shade = facing > 0 ? .62 + (lit(f) + .04 - .62) * sun : lit(f) - .04;
        q.push(base[0] + p[0] / 2, base[1] + p[1] / 2, base[2] + p[2] / 2); lum.push(shade * ao * v0 * (y < SEA - 1 ? .8 : 1));
      }
      pos.push(...q); for (let i = 0; i < 4; i++) { const cool = (1 - Math.min(1, lum[i])) * .05; col.push(c[0] * lum[i], c[1] * lum[i] + cool * .5, c[2] * lum[i] + cool); mat.push(b === B.grass && !f[1] ? 3 : f[1] && m === 3 ? 0 : m); }
      const pos4 = f[ax] > 0, fl = lum[0] + lum[2] < lum[1] + lum[3];
      const t = fl ? [1, 2, 3, 1, 3, 0] : [0, 1, 2, 0, 2, 3]; if (!pos4) t.reverse(); for (const i of t) idx.push(n + i); n += 4;
    }
  }
  if (!n) return null;
  const G = new T.BufferGeometry(); G.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3)); G.setAttribute('color', new T.BufferAttribute(new Float32Array(col), 3)); G.setAttribute('mat', new T.BufferAttribute(new Float32Array(mat), 1));
  G.setIndex(new T.BufferAttribute(n > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1)); G.computeBoundingSphere(); return G;
}
// Blockmuster (Pixel-Körnung, Ziegel, Bretter, Gras-Kante) rechnet die Grafikkarte aus der Position, ganz ohne Bilddateien.
const WORLD_VS = `attribute float mat; varying vec3 vC; varying vec3 vP; varying float vM; varying float vD;
void main(){ vC=color; vP=position; vM=mat; vec4 e=modelViewMatrix*vec4(position,1.); vD=-e.z; gl_Position=projectionMatrix*e; }`;
const WORLD_FS = `precision highp float; varying vec3 vC; varying vec3 vP; varying float vM; varying float vD; uniform vec3 fog; uniform vec2 fogD;
float h(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yzx+33.33); return fract((p.x+p.y)*p.z); }
void main(){ vec3 n=abs(normalize(cross(dFdx(vP),dFdy(vP)))); vec3 p=vP; float k=clamp(1.-(vD-14.)/34.,0.,1.); vec3 c=vC;
 vec2 uv=n.y>.5?p.xz:(n.x>.5?vec2(p.z,p.y):vec2(p.x,p.y)); float ax=n.y>.5?floor(p.y+.5):(n.x>.5?floor(p.x+.5):floor(p.z+.5)); int m=int(vM+.5);
 vec2 px=floor(uv*8.+.001); float r=h(vec3(px,ax*7.+n.x*3.+n.y*5.));
 if(m==0||m==3) c*=1.+(r-.5)*.17*k;
 if(m==3&&n.y<.5){ float f=fract(p.y); float e=.74+.13*step(.5,h(vec3(px.x,floor(p.y),ax))); if(f>e||fract(p.y)>.985) c=mix(c,vec3(.44,.70,.27)*(.62+dot(vC,vec3(.6))),.95); }
 if(m==5) c*=1.+(r-.5)*.05*k;
 if(m==1){ float row=floor(uv.y*4.+.001); vec2 g=vec2(fract(uv.x*2.+mod(row,2.)*.5),fract(uv.y*4.)); float l=step(g.x,.07)+step(g.y,.13); c*=1.-.2*min(l,1.)*k; c*=1.+(h(vec3(floor(uv.x*2.+mod(row,2.)*.5),row,ax))-.5)*.14*k; }
 if(m==2){ float g=fract(uv.y*4.); c*=1.-.18*step(g,.1)*k; c*=1.+(h(vec3(floor(uv.y*4.+.001),floor(uv.x*.5),ax))-.5)*.12*k+(r-.5)*.05*k; }
 if(m==4){ float g=fract(uv.x*4.); c*=1.-.1*step(g,.2)*k; }
 float f=smoothstep(fogD.x,fogD.y,vD); gl_FragColor=vec4(mix(c,fog,f*.92),1.); }`;

function label(text) {
  const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = 256; c.height = 56; x.font = '700 32px -apple-system,system-ui,sans-serif'; const w = Math.min(240, x.measureText(text).width + 26);
  x.fillStyle = 'rgba(12,14,22,.62)'; x.beginPath(); x.roundRect ? x.roundRect(128 - w / 2, 6, w, 44, 12) : x.rect(128 - w / 2, 6, w, 44); x.fill(); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 128, 29, 226);
  const t = new T.CanvasTexture(c); t.minFilter = T.LinearFilter; t.generateMipmaps = false;
  const s = new T.Sprite(new T.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false })); s.scale.set(1.75, .38, 1); return s;
}

export function makeGfx(canvas, W, opts = {}) {
  const R = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
  R.outputColorSpace = T.LinearSRGBColorSpace; R.toneMapping = T.NoToneMapping; R.autoClear = false;
  const scene = new T.Scene(), fogC = new T.Color(SKY); scene.background = fogC; scene.fog = new T.Fog(SKY, 46, 118);
  const cam = new T.PerspectiveCamera(62, 1, .06, 260); cam.rotation.order = 'YXZ'; scene.add(cam);
  const solidM = new T.MeshBasicMaterial({ vertexColors: true });

  // Map
  const worldM = new T.ShaderMaterial({ vertexShader: WORLD_VS, fragmentShader: WORLD_FS, vertexColors: true, uniforms: { fog: { value: fogC }, fogD: { value: [46, 122] } } });
  let tris = 0; for (let z = 0; z < SZ; z += 16) for (let x = 0; x < SX; x += 16) { const g = chunk(W, x, z); if (g) { tris += g.index.count / 3; const m = new T.Mesh(g, worldM); m.matrixAutoUpdate = false; scene.add(m); } }
  // Himmel, Sonne, Wolken, Meer
  const sky = new T.Mesh(boxes([[0, 0, 0, 2, 2, 2, 0xffffff]]), new T.ShaderMaterial({ side: T.BackSide, depthWrite: false, depthTest: false, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*vec4(mat3(modelViewMatrix)*position*50.,1.);}', fragmentShader: `precision mediump float;varying vec3 p;uniform vec3 a;uniform vec3 b;uniform vec3 s;void main(){vec3 d=normalize(p);float t=clamp(d.y*1.5,0.,1.);vec3 c=mix(a,b,t*(1.6-.6*t));vec3 q=d-s*dot(d,s);float m=max(abs(q.x),max(abs(q.y),abs(q.z)));if(dot(d,s)>0.&&m<.045)c=vec3(1.,.96,.78);else{float g=max(dot(d,s)-.8,0.)*5.;c+=vec3(1.,.85,.5)*g*g*g*.35;}gl_FragColor=vec4(c,1.);}`, uniforms: { a: { value: new T.Color(SKY) }, b: { value: new T.Color(SKY_TOP) }, s: { value: new T.Vector3(...SUN) } } }));
  sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);
  const cl = []; for (let i = 0; i < 16; i++) { const a = i * 2.4, r = 30 + (i * 37 % 60), x = Math.cos(a) * r, z = Math.sin(a) * r, y = 58 + i % 4 * 5, w = 8 + i * 5 % 9; cl.push([x, y, z, w, 2, 5 + i % 4, 0xffffff], [x + 2, y + 1.6, z + .6, w * .55, 1.8, 3.6, 0xffffff], [x - w * .3, y - .2, z + 2, w * .6, 1.6, 4, 0xF3F8FC]); }
  const clouds = new T.Mesh(boxes(cl), new T.MeshBasicMaterial({ vertexColors: true, color: 0xffffff, fog: false, transparent: true, opacity: .94 })); clouds.material.color.setRGB(1.25, 1.27, 1.3); clouds.position.set(MID, 0, MID); scene.add(clouds);
  const seaG = new T.BufferGeometry(); seaG.setAttribute('position', new T.BufferAttribute(new Float32Array([-200, 0, -200, -200, 0, 300, 300, 0, 300, 300, 0, -200]), 3)); seaG.setIndex([0, 1, 2, 0, 2, 3]);
  const seaU = { t: { value: 0 }, fog: { value: fogC }, fogD: { value: [46, 122] } };
  const sea = new T.Mesh(seaG, new T.ShaderMaterial({ transparent: true, side: T.DoubleSide, uniforms: seaU, vertexShader: 'varying vec3 p;varying float d;void main(){p=position;vec4 e=modelViewMatrix*vec4(position,1.);d=-e.z;gl_Position=projectionMatrix*e;}', fragmentShader: `precision highp float;varying vec3 p;varying float d;uniform float t;uniform vec3 fog;uniform vec2 fogD;float h(vec2 q){return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453);}void main(){vec2 c=floor(p.xz*1.);float w=sin(c.x*.55+t*1.1)*cos(c.y*.5-t*.8);float k=clamp(1.-d/70.,0.,1.);float g=step(.86,w*.5+.5+(h(c)-.5)*.25)*k;vec3 q=mix(vec3(.16,.52,.78),vec3(.27,.66,.88),w*.25+.5)+g*.12;float f=smoothstep(fogD.x,fogD.y,d);gl_FragColor=vec4(mix(q,fog,f*.92),mix(.8,1.,f));}` }));
  sea.position.y = SEA - .22; scene.add(sea);

  // Kisten
  const cbG = boxes(CHEST.base), clG = boxes(CHEST.lid), glowG = new T.BufferGeometry();
  { const p = [], a = []; for (let i = 0; i < 2; i++) { const x = i ? 0 : .34, z = i ? .34 : 0; p.push(-x, 0, -z, x, 0, z, x, 2.3, z, -x, 0, -z, x, 2.3, z, -x, 2.3, -z); a.push(1, 1, .75, 1, 1, .75, 0, 0, 0, 1, 1, .75, 0, 0, 0, 0, 0, 0); } glowG.setAttribute('position', new T.BufferAttribute(new Float32Array(p), 3)); glowG.setAttribute('color', new T.BufferAttribute(new Float32Array(a), 3)); }
  const glowM = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .4, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
  const chests = W.chests.map((c, i) => { const g = new T.Group(), b = new T.Mesh(cbG, solidM), l = new T.Mesh(clG, solidM), w = new T.Mesh(glowG, glowM); l.position.set(0, .48, .31); w.position.y = .45; g.add(b, l, w); g.position.set(c.x, c.y, c.z); g.rotation.y = [0, Math.PI / 2, Math.PI, -Math.PI / 2][i % 4]; scene.add(g); return { g, l, w, k: 0 }; });

  // Luftschiff
  const ship = new T.Mesh(boxes(SHIPM), solidM); ship.visible = false; scene.add(ship);

  // Zone: leuchtende Wand
  const zg = new T.BufferGeometry(); { const p = [], n = 72; for (let i = 0; i < n; i++) { const a = i / n * 6.28319, b = (i + 1) / n * 6.28319, x0 = Math.cos(a), z0 = Math.sin(a), x1 = Math.cos(b), z1 = Math.sin(b); p.push(x0, 0, z0, x1, 0, z1, x1, 1, z1, x0, 0, z0, x1, 1, z1, x0, 1, z0); } zg.setAttribute('position', new T.BufferAttribute(new Float32Array(p), 3)); }
  const zoneU = { t: { value: 0 }, r: { value: 50 }, a: { value: 1 } };
  const zone = new T.Mesh(zg, new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, uniforms: zoneU, vertexShader: 'varying vec3 p;uniform float r;void main(){p=vec3(atan(position.z,position.x)*r,position.y*60.,0.);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: `precision highp float;varying vec3 p;uniform float t;uniform float a;void main(){vec2 c=floor(p.xy);float w=.5+.5*sin(c.x*.9+c.y*.7-t*2.2);float e=step(.93,fract(p.x))+step(.93,fract(p.y));float k=exp(-p.y*.055);gl_FragColor=vec4(mix(vec3(.55,.25,1.),vec3(.95,.45,1.),w),(.14+.13*w+.22*min(e,1.)*k)*a*(.35+.65*k));}` })); zone.frustumCulled = false; zone.renderOrder = 5; scene.add(zone);

  // Figuren
  const chute = boxes([[0, 0, 0, 1.7, .12, 1.1, 0xF5C542], [-1, -.18, 0, .5, .12, 1.1, 0xE5484D], [1, -.18, 0, .5, .12, 1.1, 0xE5484D], [-.6, -.55, 0, .04, .9, .04, 0xffffff], [.6, -.55, 0, .04, .9, .04, 0xffffff]]);
  const gunG = {}; for (const k in GUNS) gunG[k] = boxes(GUNS[k].boxes);
  const figs = new Map();
  function fig(p) {
    const F = figure(p.color, p.id), m = new T.MeshBasicMaterial({ vertexColors: true }), g = new T.Group(), up = new T.Group(), hd = new T.Mesh(boxes(F.head), m), bd = new T.Mesh(boxes(F.body), m), ag = boxes(F.arm), lg = boxes(F.leg);
    const aL = new T.Mesh(ag, m), aR = new T.Mesh(ag, m), lL = new T.Mesh(lg, m), lR = new T.Mesh(lg, m), gun = new T.Mesh(gunG.rifle, m), ch = new T.Mesh(chute, solidM), nm = label(p.name);
    up.position.y = .74; hd.position.y = .64; aL.position.set(-.335, .56, 0); aR.position.set(.335, .56, 0); lL.position.set(-.13, .74, 0); lR.position.set(.13, .74, 0); gun.scale.setScalar(1.35); ch.position.y = 2.9; nm.position.y = 2.2;
    up.add(bd, hd, aL, aR, gun); g.add(up, lL, lR, ch, nm); g.rotation.order = 'YXZ'; scene.add(g);
    const f = { g, up, hd, aL, aR, lL, lR, gun, ch, nm, m, flash: 0, los: 0, seen: false, x: p.x, z: p.z }; figs.set(p.id, f); return f;
  }

  // Teilchen und Leuchtspuren: je ein Zeichenaufruf
  const NP = 420, NT = 48, cubeG = boxes([[0, 0, 0, 1, 1, 1, 0xffffff]]), inst = (n, m) => { const i = new T.InstancedMesh(cubeG, m, n); i.instanceMatrix.setUsage(T.DynamicDrawUsage); i.instanceColor = new T.InstancedBufferAttribute(new Float32Array(n * 3), 3); i.instanceColor.setUsage(T.DynamicDrawUsage); i.frustumCulled = false; i.count = 0; scene.add(i); return i; };
  const pI = inst(NP, new T.MeshBasicMaterial({ vertexColors: true })), tI = inst(NT, new T.MeshBasicMaterial({ transparent: true, opacity: .75, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
  let parts = [], trc = [];
  const spark = (at, c, n, v, s, o = {}) => { for (let i = 0; i < n && parts.length < NP; i++) parts.push({ x: at[0], y: at[1], z: at[2], vx: (Math.random() - .5) * v + (o.n?.[0] || 0) * v * .5, vy: Math.random() * v * .7 + (o.up || 0), vz: (Math.random() - .5) * v + (o.n?.[2] || 0) * v * .5, s: s * (.6 + Math.random() * .8), c: Array.isArray(c) ? c[i % c.length] : c, t: 0, life: (o.life || .6) * (.7 + Math.random() * .6), g: o.g ?? 14 }); };

  // Eigene Waffe: eigene Szene, damit sie nie in Wänden steckt
  const vs = new T.Scene(), vc = new T.PerspectiveCamera(50, 1, .02, 5), vg = new T.Group(), vgun = new T.Mesh(gunG.rifle, solidM), hand = new T.Mesh(cubeG, solidM), hand2 = new T.Mesh(cubeG, solidM), flash = new T.Mesh(cubeG, new T.MeshBasicMaterial({ color: 0xFFE9A0, transparent: true, opacity: .9, blending: T.AdditiveBlending })), item = new T.Group();
  const arm = boxes([[0, 0, 0, .075, .075, .1, 0xF0C49A], [0, 0, .15, .085, .085, .2, 0x5B5BF0]]); hand.geometry = arm; hand2.geometry = arm; vg.add(vgun, hand, hand2, flash); vs.add(vg, item);
  const itemM = {}; for (const k in HEAL_BOX) { const m = new T.Mesh(boxes(HEAL_BOX[k]), solidM); itemM[k] = m; m.visible = false; item.add(m); }

  let w = 0, h = 0, pr = 1, adsK = 0, kick = 0, swapK = 0, lastGun = '', bob = 0, fov = 62, lastYaw = 0, swayX = 0, shake = 0, tt = 0;
  const mt = new T.Matrix4(), qt = new T.Quaternion(), v3 = new T.Vector3(), s3 = new T.Vector3(), col = new T.Color(), e3 = new T.Euler(), zero = new T.Vector3(0, 0, 1);
  const size = (W2, H2, ratio) => { w = W2; h = H2; pr = ratio; R.setPixelRatio(ratio); R.setSize(w, h, false); cam.aspect = vc.aspect = w / h; cam.updateProjectionMatrix(); vc.updateProjectionMatrix(); };

  // Was seit dem letzten Bild passiert ist → Effekte
  function events(ev, me) {
    for (const e of ev) {
      if (e.e === 'shot') {
        const d = dirOf(e.p.yaw, e.p.pitch), r = [Math.cos(e.p.yaw), 0, -Math.sin(e.p.yaw)], own = e.p === me, sc = own && e.p.ads && WEAPONS[e.w].scope;
        const from = own ? [e.o[0] + d[0] * .7 + r[0] * (e.p.ads ? .02 : .2), e.o[1] + d[1] * .7 - (e.p.ads ? .08 : .17), e.o[2] + d[2] * .7 + r[2] * (e.p.ads ? .02 : .2)] : [e.p.x + d[0] * .95 + r[0] * .22, e.p.y + 1.25 + d[1] * .9, e.p.z + d[2] * .95 + r[2] * .22];
        if (own) { kick = Math.min(1.4, kick + (e.w === 'rifle' ? .45 : 1)); flash.userData.t = .05; } else spark(from, [0xFFE08A, 0xFFB347], 3, 1.5, .07, { life: .1, g: 0 });
        e.ends.forEach((x, i) => { if (!sc && (i < 4 || !(i % 2))) trc.push({ a: from, b: x.at, t: 0, own }); if (x.n) spark(x.at, x.b && LOOK[x.b] ? LOOK[x.b][1] : 0xcccccc, e.ends.length > 1 ? 2 : 5, 3, .07, { n: x.n }); });
        while (trc.length > NT) trc.shift();
      } else if (e.e === 'hurt') { const f = figs.get(e.p.id); if (f) f.flash = .12; if (e.at && !e.kill) spark(e.at, e.p.sh > 0 ? [0x7FD6FF, 0xffffff] : [0xffffff, e.p.color], 5, 3, .07); if (e.p === me) shake = Math.min(1, shake + .35); }
      else if (e.e === 'kill') spark([e.p.x, e.p.y + 1, e.p.z], [e.p.color, 0xF0C49A, 0x343A4A, e.p.color], 34, 7, .2, { up: 2.5, life: 1.1 });
      else if (e.e === 'chest') { const c = W.chests[e.i]; spark([c.x, c.y + .7, c.z], [0xFFE08A, 0xF5C542, 0xffffff], 16, 4, .09, { up: 2.5, life: .8 }); }
      else if (e.e === 'land') spark([e.p.x, e.p.y + .1, e.p.z], 0xEFE6D0, 10, 4, .12, { g: 4 });
      else if (e.e === 'healed') spark([e.p.x, e.p.y + 1, e.p.z], e.kind === 'shield' ? 0x4CC3FF : 0x4ADE80, 12, 2, .08, { up: 2, g: -1, life: .8 });
      else if (e.e === 'blocked' && e.at) spark(e.at, 0xffffff, 4, 2, .06, { life: .3 });
    }
  }
  function drawFig(G, p, dt, me, third) {
    const f = figs.get(p.id) || fig(p), show = (p !== me || third) && p.st !== 'dead' && p.st !== 'gone'; f.g.visible = show; if (!show) return;
    f.g.position.set(p.x, p.y + p.sy * (p.st === 'alive' ? 1 : 0), p.z); f.g.rotation.y = p.yaw;
    const ship2 = p.st === 'ship', v = ship2 ? 0 : Math.hypot(p.vx, p.vz), k = Math.min(1, v / 4), a = Math.sin(p.walk * 2.2) * .85 * k, drop = p.st === 'drop', fwd = -(p.vx * Math.sin(p.yaw) + p.vz * Math.cos(p.yaw)) < -.5 ? -1 : 1;
    f.lL.rotation.x = drop ? .3 : p.ground || ship2 ? a * fwd : .5; f.lR.rotation.x = drop ? -.2 : p.ground || ship2 ? -a * fwd : -.35; f.up.rotation.x = drop && !p.glide ? -.9 : 0; f.up.position.y = .74 + (p.ground ? Math.abs(Math.cos(p.walk * 2.2)) * .04 * k : 0);
    const pi = Math.max(-1.1, Math.min(1.1, p.pitch)); f.hd.rotation.x = pi * .8;
    const busy = p.reload > 0 || p.healing, up = Math.PI / 2 + pi; f.gun.visible = !drop && !ship2;
    if (drop) { f.aL.rotation.set(p.glide ? 2.9 : 1.2, 0, -.5); f.aR.rotation.set(p.glide ? 2.9 : 1.2, 0, .5); } else if (ship2) { f.aL.rotation.set(-a * .5, 0, 0); f.aR.rotation.set(a * .5, 0, 0); }
    else { f.aR.rotation.set(up, 0, busy ? -.25 : 0); f.aL.rotation.set(up - (busy ? .5 : .05), 0, .62); const key = p.load[p.cur]; f.gun.geometry = gunG[key]; f.gun.position.set(.27, .6 + Math.sin(pi) * .5, -.62 * Math.cos(pi)); f.gun.rotation.set(pi - (busy ? .6 : 0), 0, 0); }
    f.ch.visible = drop && !!p.glide; f.flash = Math.max(0, f.flash - dt);
    const pulse = p.prot > 0 && p.st === 'alive' ? 1.25 + Math.sin(tt * 14) * .35 : 1; if (f.flash > 0) f.m.color.setRGB(2.6, 1.5, 1.5); else f.m.color.setRGB(pulse, pulse, pulse * 1.05);
    // Name nur bei freier Sicht
    if ((f.los -= dt) <= 0) { f.los = .2 + Math.random() * .1; const o = [cam.position.x, cam.position.y, cam.position.z], q = [p.x - o[0], p.y + 1.7 - o[1], p.z - o[2]], l = Math.hypot(...q); f.seen = l < 45 && !third && !ship2 && !ray(W, o, q.map(c => c / l), l); }
    f.nm.visible = f.seen; const sc = Math.max(.6, Math.hypot(p.x - cam.position.x, p.z - cam.position.z) / 13) * (fov / 62); f.nm.scale.set(1.75 * sc, .38 * sc, 1);
  }
  // Eigene Waffe in der Hand: wippt, federt zurück, senkt sich beim Nachladen
  function drawGun(p, dt) {
    const key = p.load[p.cur], wp = WEAPONS[key]; if (key !== lastGun) { lastGun = key; swapK = 1; vgun.geometry = gunG[key]; } swapK = Math.max(0, swapK - dt * 3.4);
    adsK += ((p.ads ? 1 : 0) - adsK) * Math.min(1, dt * 14); kick *= Math.exp(-11 * dt);
    const v = Math.hypot(p.vx, p.vz) / 6 * (p.ground ? 1 : .2); bob += v * dt * 10.5; const b = v * (1 - adsK * .85), dy = lastYaw - p.yaw; lastYaw = p.yaw; swayX += (Math.max(-.05, Math.min(.05, dy * .5)) - swayX) * Math.min(1, dt * 9);
    const rl = p.reload > 0 ? Math.sin(Math.min(1, (1 - p.reload / wp.load)) * Math.PI) : 0, down = Math.max(swapK * swapK, p.healing ? 1 : 0), k = 1 - adsK;
    vg.visible = !(wp.scope && adsK > .75);
    vg.position.set(.2 * k + swayX + Math.cos(bob) * .012 * b, -.2 * k - .115 * adsK - Math.abs(Math.sin(bob)) * .016 * b - rl * .1 - down * .4, -.62 + adsK * .16 + kick * .07);
    vg.rotation.set(kick * .16 * (1 - adsK * .6) - rl * .55 - down * .6, .05 * k + swayX * 1.4, rl * .5 + swayX);
    const long = key !== 'pistol'; hand.position.set(.012, -.09, .05 + (key === 'sniper' ? .07 : key === 'shotgun' ? .09 : key === 'rifle' ? .05 : 0)); hand.rotation.set(-.35, .12, 0); hand2.position.set(-.035, long ? -.065 + rl * -.05 : -.1, long ? -.24 + rl * .16 : .055); hand2.rotation.set(-.32, long ? -.62 : -.35, 0);
    flash.userData.t = Math.max(0, (flash.userData.t || 0) - dt); flash.visible = flash.userData.t > 0; if (flash.visible) { const s = .06 + Math.random() * .05; flash.position.set(0, .03, GUNS[key].muzzle - .05); flash.scale.set(s, s, s * 1.8); flash.rotation.z = Math.random() * 3; }
    for (const q in itemM) itemM[q].visible = p.healing === q; if (p.healing) { const q = 1 - p.healT / HEALS[p.healing].time; item.position.set(.05, -.13 + Math.min(.05, q * .4) + Math.sin(tt * 9) * .006, -.42); item.rotation.set(.15, tt * .8 % 6.28 * (p.healing === 'medi' ? 0 : 1), 0); }
  }

  // view: { mode: 'play'|'orbit'|'dead', me, yaw, pitch, t }
  function draw(G, view, dt) {
    tt += dt; const me = view.me, orbit = view.mode === 'orbit', third = orbit || view.mode === 'dead' || me.st === 'ship' || me.st === 'drop'; shake = Math.max(0, shake - dt * 3);
    seaU.t.value = zoneU.t.value = tt; clouds.position.x = MID + Math.sin(tt * .012) * 20; glowM.opacity = .34 + Math.sin(tt * 2.6) * .1;
    if (orbit) { const a = view.t * .07 + .6; cam.position.set(MID + Math.cos(a) * 47, 31, MID + Math.sin(a) * 47); cam.lookAt(MID, 5, MID); fov = 50; }
    else if (third) {                                                            // Verfolgerblick: Luftschiff, Absprung, nach dem Tod
      const ds = me.st === 'ship' ? 13 : view.mode === 'dead' ? 6 : 5.5, d = dirOf(view.yaw, view.pitch), c = [me.x, me.y + (me.st === 'ship' ? 2.5 : 1.7), me.z], back = d.map(q => -q), hit = me.st === 'ship' ? null : ray(W, c, back, ds), l = Math.max(.6, (hit ? hit.t - .25 : ds)), ny = Math.max(.5, c[1] + back[1] * l);
      cam.position.set(c[0] + back[0] * l, ny, c[2] + back[2] * l); cam.rotation.set(view.pitch, view.yaw, 0); fov = 62;
    } else {
      const wp = weapon(me), tf = me.ads ? wp.fov : 62, b = Math.hypot(me.vx, me.vz) / 6 * (me.ground ? 1 : 0) * (1 - adsK); fov += (tf - fov) * Math.min(1, dt * 14);
      cam.position.set(me.x, eyeSmooth(me) + Math.abs(Math.sin(bob)) * .035 * b, me.z); cam.rotation.set(view.pitch + kick * .012, view.yaw, shake * .03 * Math.sin(tt * 40));
    }
    if (Math.abs(cam.fov - fov) > .05) { cam.fov = fov; cam.updateProjectionMatrix(); }
    G.players.forEach(p => drawFig(G, p, dt, me, third && !orbit)); if (orbit) figs.forEach(f => { f.g.visible = false; });
    G.chests.forEach((c, i) => { const o = chests[i], open = c.open > 0 && !orbit; o.k += ((open ? 1 : 0) - o.k) * Math.min(1, dt * 8); o.l.rotation.x = o.k * 1.9; o.w.visible = !open; o.g.visible = Math.hypot(c.x - cam.position.x, c.z - cam.position.z) < 75; });
    ship.visible = !orbit && G.t < 14; if (ship.visible) { const k = Math.max(0, G.t - 9); ship.position.set(G.ship.x + G.ship.dx * k * 9, 44 + k * .8, G.ship.z + G.ship.dz * k * 9); ship.rotation.y = Math.atan2(-G.ship.dx, -G.ship.dz); }
    zone.visible = !orbit && G.zone.r < 49.9; if (zone.visible) { zone.position.set(G.zone.x, 0, G.zone.z); zone.scale.set(G.zone.r, 60, G.zone.r); zoneU.r.value = Math.round(G.zone.r * 6.28319) / 6.28319; zoneU.a.value = G.zone.shrinking ? 1.25 : 1; }
    // Teilchen
    let n = 0; parts = parts.filter(p => (p.t += dt) < p.life);
    for (const p of parts) { p.vy -= p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.g > 0 && p.vy < 0 && W.solid(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))) { p.y -= p.vy * dt; p.vy *= -.25; p.vx *= .5; p.vz *= .5; } const s = p.s * Math.min(1, (p.life - p.t) / p.life * 2.2); mt.makeRotationY(p.t * 5 + p.s * 90); mt.scale(s3.set(s, s, s)); mt.setPosition(p.x, p.y, p.z); pI.setMatrixAt(n, mt); pI.setColorAt(n++, col.setHex(p.c)); }
    pI.count = n; if (n) { pI.instanceMatrix.needsUpdate = true; pI.instanceColor.needsUpdate = true; }
    n = 0; trc = trc.filter(x => (x.t += dt) < .09);
    for (const x of trc) { v3.set(x.b[0] - x.a[0], x.b[1] - x.a[1], x.b[2] - x.a[2]); const l = v3.length(); if (l < .5) continue; v3.divideScalar(l); const seg = Math.min(l, 9), at = Math.min(l - seg / 2, seg / 2 + x.t / .09 * l * .9); qt.setFromUnitVectors(zero, v3); mt.compose(s3.set(x.a[0] + v3.x * at, x.a[1] + v3.y * at, x.a[2] + v3.z * at), qt, e3Scale(.022, .022, seg)); tI.setMatrixAt(n, mt); tI.setColorAt(n++, col.setHex(x.own ? 0xFFE9A0 : 0xFFC27A)); }
    tI.count = n; if (n) { tI.instanceMatrix.needsUpdate = true; tI.instanceColor.needsUpdate = true; }
    sky.visible = true; R.clear(); R.render(scene, cam);
    if (!third && me.st === 'alive') { drawGun(me, dt); if (vg.visible || me.healing) { R.clearDepth(); R.render(vs, vc); } }
  }
  const sc3 = new T.Vector3(), e3Scale = (a, b, c) => sc3.set(a, b, c);
  // Punkt in der Welt → Bildschirm (0..1) oder null, wenn er hinter der Kamera liegt
  const project = at => { v3.set(at[0], at[1], at[2]).project(cam); return v3.z > 1 || Math.abs(v3.x) > 1.1 || Math.abs(v3.y) > 1.1 ? null : [(v3.x + 1) / 2, (1 - v3.y) / 2]; };
  function reset() { figs.forEach(f => { scene.remove(f.g); f.nm.material.map.dispose(); f.nm.material.dispose(); f.m.dispose(); [f.hd, f.bd, f.aL, f.lL].forEach(m => m?.geometry.dispose()); }); figs.clear(); parts = []; trc = []; adsK = kick = 0; }
  function dispose() { reset(); scene.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); R.dispose(); R.forceContextLoss(); }
  return { draw, events, size, project, reset, dispose, info: () => ({ tris, calls: R.info.render.calls, pr }), get adsK() { return adsK; }, get fov() { return fov; } };
}
