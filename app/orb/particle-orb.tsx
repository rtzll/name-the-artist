import { useEffect, useRef } from "react";
import { ROUND_MS } from "../../src/shared/game";
import { readLevels } from "./audio";
import { createCards, createGlass, measureCards } from "./glass";
import { createFollower, createSpring, orbColor } from "./ramp";

// The app's light source: a sphere of points behind every screen. Between
// rounds it idles, dim and cool, beside whatever element carries
// data-orb-anchor (the sleeve's record). During a round it moves to the centre,
// brightens, follows the clip (bass swells it, vocals ripple it, highs make it
// shimmer) and heats from blue to red as the time runs out; afterwards it cools.
// The cards above it are glass that bends its light (see glass.ts).

const vertexShader = `
precision highp float;
attribute vec3 aDir;
attribute float aSeed;
uniform float uTime, uBass, uMid, uHigh, uUrgency, uPx;
uniform vec2 uScale, uRot, uCenter;
varying float vAlpha, vSpark;
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.); const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.; vec4 s1=floor(b1)*2.+1.; vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.); m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float hash(float n){ return fract(sin(n)*43758.5453); }
vec3 turn(vec3 p){
  float cy=cos(uRot.x), sy=sin(uRot.x); p=vec3(cy*p.x+sy*p.z, p.y, -sy*p.x+cy*p.z);
  float cx=cos(uRot.y), sx=sin(uRot.y); return vec3(p.x, cx*p.y-sx*p.z, sx*p.y+cx*p.z);
}
void main(){
  vec3 d = aDir;
  float t = uTime;
  float r = 1.0 + uBass * 0.13;
  float lobes = snoise(d * 1.5 + vec3(0.0, t * 0.30, t * 0.11));
  float fine = snoise(d * 4.2 + vec3(t * 0.7));
  r += lobes * (0.03 + uMid * 0.09 + uUrgency * 0.03) + fine * (0.008 + uMid * 0.035);
  r += sin(d.y * 11.0 - t * 4.5 + lobes * 3.0) * uMid * 0.02;
  r += (aSeed - 0.5) * 0.02;
  r += (hash(aSeed * 917.0 + floor(t * 24.0)) - 0.5) * uHigh * 0.02;
  vec3 p = turn(d * r);
  vec3 n = turn(d);
  float persp = 3.4 / (3.4 - p.z);
  gl_Position = vec4(uCenter + p.xy * persp * uScale, 0.0, 1.0);
  float rim = 1.0 - abs(n.z);
  vAlpha = (0.10 + 0.9 * pow(rim, 3.0)) * (0.75 + 0.25 * n.z) * (0.8 + uBass * 0.5);
  vSpark = step(0.996 - uHigh * 0.012, hash(aSeed * 311.0 + floor(t * 12.0)));
  gl_PointSize = uPx * (1.0 + aSeed * 0.7 + vSpark * 1.2) * persp;
}`;

const fragmentShader = `
precision mediump float;
uniform vec3 uColor;
varying float vAlpha, vSpark;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = min(1.0, smoothstep(0.5, 0.05, d) * vAlpha * 1.5);
  vec3 c = mix(uColor, vec3(1.0), 0.04 + vSpark * 0.5);
  gl_FragColor = vec4(c * a, a);
}`;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

// Points on a Fibonacci sphere, jittered so they read as dust, not a lattice.
function spherePoints(count: number) {
  const data = new Float32Array(count * 4);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count + (Math.random() - 0.5) * 0.004;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = i * golden + (Math.random() - 0.5) * 0.02;
    const x = Math.cos(phi) * ring;
    const z = Math.sin(phi) * ring;
    const length = Math.hypot(x, y, z);
    data.set([x / length, y / length, z / length, Math.random()], i * 4);
  }
  return data;
}


export function ParticleOrb({
  playing,
  endsAt,
  offset,
}: {
  playing: boolean;
  endsAt: number;
  offset: number;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const clock = useRef({ endsAt, offset });
  clock.current = { endsAt, offset };
  const live = useRef(playing);
  live.current = playing;

  useEffect(() => {
    const frame = layer.current;
    if (!frame) return;
    // A fresh canvas per mount: React's dev double-mount would otherwise reuse a
    // context the first cleanup already released.
    const element = document.createElement("canvas");
    frame.append(element);
    const gl = element.getContext("webgl", {
      antialias: false,
      premultipliedAlpha: true,
    });
    if (!gl) {
      element.remove();
      return;
    }

    const vs = compile(gl, gl.VERTEX_SHADER, vertexShader);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fragmentShader);
    const program = gl.createProgram();
    if (!vs || !fs || !program) {
      element.remove();
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      element.remove();
      return;
    }
    gl.useProgram(program);

    const count = matchMedia("(max-width: 640px)").matches ? 8000 : 16000;
    const points = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, points);
    gl.bufferData(gl.ARRAY_BUFFER, spherePoints(count), gl.STATIC_DRAW);
    const dir = gl.getAttribLocation(program, "aDir");
    const seed = gl.getAttribLocation(program, "aSeed");
    // The glass pass binds its own program and buffer, so rebind every frame.
    const usePoints = () => {
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, points);
      gl.enableVertexAttribArray(dir);
      gl.vertexAttribPointer(dir, 3, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(seed);
      gl.vertexAttribPointer(seed, 1, gl.FLOAT, false, 16, 12);
    };
    const at = (name: string) => gl.getUniformLocation(program, name);
    const u = {
      time: at("uTime"),
      bass: at("uBass"),
      mid: at("uMid"),
      high: at("uHigh"),
      urgency: at("uUrgency"),
      px: at("uPx"),
      scale: at("uScale"),
      rot: at("uRot"),
      center: at("uCenter"),
      color: at("uColor"),
    };
    gl.enable(gl.BLEND);
    const glass = createGlass(gl);
    const cards = createCards();
    // The cards' CSS drops its own frost once this is set (see style.css).
    if (glass) frame.dataset.glass = "";

    let ratio = 1;
    const resize = () => {
      ratio = Math.min(2, devicePixelRatio || 1);
      element.width = Math.max(1, Math.round(element.clientWidth * ratio));
      element.height = Math.max(1, Math.round(element.clientHeight * ratio));
      gl.viewport(0, 0, element.width, element.height);
      glass?.resize(element.width, element.height);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);

    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const bassLevel = createFollower(0.55, 0.1, 0.35);
    const midLevel = createFollower(0.3, 0.08, 0.25);
    const highLevel = createFollower(0.6, 0.15, 0.12);
    // Critically damped, so the orb glides between screens without overshoot.
    const centreX = createSpring(0.6);
    const centreY = createSpring(0.6);
    const radius = createSpring(0.6);
    const root = frame.parentElement ?? document;
    const page = document.documentElement;
    let bass = 0;
    let mid = 0;
    let high = 0;
    let spin = 0;
    let heat = 0;
    let last = performance.now();
    let request = 0;

    const draw = (now: number) => {
      request = requestAnimationFrame(draw);
      const playing = live.current;
      // Idle between rounds at half the frame rate; nothing there moves fast.
      if (!playing && now - last < 30) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      const remaining = Math.max(
        0,
        Math.min(
          ROUND_MS,
          clock.current.endsAt - Date.now() - clock.current.offset,
        ),
      );
      // Heat follows the clock during a round and cools off afterwards.
      if (playing) heat = 1 - remaining / ROUND_MS;
      else heat *= Math.exp(-dt / 0.7);
      const levels = playing && remaining > 0 ? readLevels() : null;
      if (levels) {
        bass = bassLevel(levels.bass);
        mid = midLevel(levels.mid);
        high = highLevel(levels.high);
      } else {
        bass *= 0.92;
        mid *= 0.92;
        high *= 0.9;
      }
      const calm = motion.matches ? 0.3 : 1;
      const urgency = Math.max(0, (heat - 0.5) / 0.5);
      if (!motion.matches)
        spin += dt * ((playing ? 0.08 : 0.04) + urgency * 0.25 + bass * 0.1);
      const [r, g, b] = orbColor(heat);
      const dark = page.classList.contains("dark");

      // Where it sits: beside the anchor if the screen has one, else centred.
      const width = element.clientWidth;
      const height = element.clientHeight;
      const anchor = root.querySelector<HTMLElement>("[data-orb-anchor]");
      const box = anchor?.getBoundingClientRect();
      const anchored = !playing && box && box.width > 1;
      const instant = motion.matches;
      const x = centreX(anchored ? box.left + box.width / 2 : width / 2, dt, instant);
      const y = centreY(anchored ? box.top + box.height / 2 : height / 2, dt, instant);
      const size = radius(
        anchored ? box.width * 0.47 : Math.min(width, height) * 0.36,
        dt,
        instant,
      );

      // Additive light on a dark page; ordinary paint on a light one, where
      // added light would wash out to white.
      if (dark) gl.blendFunc(gl.ONE, gl.ONE);
      else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const tone = dark ? 1 : 0.62; // deeper ink so it holds up on white
      if (glass) glass.begin();
      usePoints();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.time, motion.matches ? 0 : now / 1000);
      gl.uniform1f(u.bass, bass * calm);
      gl.uniform1f(u.mid, mid * calm);
      gl.uniform1f(u.high, high * calm);
      gl.uniform1f(u.urgency, urgency * calm);
      gl.uniform1f(u.px, 1.5 * ratio);
      gl.uniform2f(u.center, (x / width) * 2 - 1, 1 - (y / height) * 2);
      gl.uniform2f(u.scale, (size / width) * 2, (size / height) * 2);
      gl.uniform2f(u.rot, spin, 0.35 + Math.sin(now / 5000) * 0.15 * calm);
      gl.uniform3f(u.color, r * tone, g * tone, b * tone);
      gl.drawArrays(gl.POINTS, 0, count);
      if (glass) {
        measureCards(root, ratio, element.height, cards);
        glass.finish(cards, ratio, dark ? 0.22 : 0.5);
      }

      // The page reads the orb's colour too: the round clock heats with it.
      page.style.setProperty(
        "--orb-glow",
        `${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)}`,
      );
      frame.style.setProperty("--orb-energy", (0.5 + bass * 0.5).toFixed(3));
      frame.style.setProperty("--orb-x", `${((x / width) * 100).toFixed(2)}%`);
      frame.style.setProperty("--orb-y", `${((y / height) * 100).toFixed(2)}%`);
    };
    request = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(request);
      observer.disconnect();
      glass?.dispose();
      delete frame.dataset.glass;
      page.style.removeProperty("--orb-glow");
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      element.remove();
    };
  }, []);

  return (
    <div
      className="round-orb"
      ref={layer}
      data-playing={playing || undefined}
      aria-hidden="true"
    />
  );
}
