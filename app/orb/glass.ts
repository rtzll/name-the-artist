// Liquid-glass cards over the orb. A web page can only blur what is behind it,
// not bend it, but the only thing behind the host's cards is the orb, which we
// draw ourselves. So the orb is drawn off screen, and a final pass copies it to
// the canvas: unchanged outside the cards, and inside each card's rounded shape
// frosted, bent toward the rim like thick glass, split into colour at the edge,
// with a thin highlight along the top.

export const MAX_CARDS = 6;

const quadVertex = `
attribute vec2 aPos;
varying vec2 vUv;
void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

// Quarter-size copy for the frosted blur: four bilinear taps, a 4x4 box.
const downsampleFragment = `
precision mediump float;
uniform sampler2D uSource;
uniform vec2 uTexel;
varying vec2 vUv;
void main(){
  gl_FragColor = 0.25 * (
    texture2D(uSource, vUv + uTexel * vec2(-1.0, -1.0)) +
    texture2D(uSource, vUv + uTexel * vec2( 1.0, -1.0)) +
    texture2D(uSource, vUv + uTexel * vec2(-1.0,  1.0)) +
    texture2D(uSource, vUv + uTexel * vec2( 1.0,  1.0)));
}`;

const glassFragment = `
precision highp float;
uniform sampler2D uSharp, uSoft;
uniform vec2 uSize;
uniform vec4 uRects[${MAX_CARDS}];
uniform float uRadii[${MAX_CARDS}];
uniform int uCount;
uniform float uBevel, uBend, uBlur, uRim, uShine;
varying vec2 vUv;

float box(vec2 p, vec4 r, float radius){
  vec2 c = (r.xy + r.zw) * 0.5;
  vec2 q = abs(p - c) - (r.zw - r.xy) * 0.5 + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

vec3 sampleSplit(vec2 uv, vec2 bend){
  // Red bends least and blue most, so the rim fringes like real glass.
  return vec3(
    texture2D(uSoft, uv + bend * 0.92).r,
    texture2D(uSoft, uv + bend).g,
    texture2D(uSoft, uv + bend * 1.1).b);
}

void main(){
  vec2 p = vUv * uSize;
  vec4 sharp = texture2D(uSharp, vUv);
  float d = 1e5;
  vec4 rect = vec4(0.0);
  float radius = 0.0;
  for (int i = 0; i < ${MAX_CARDS}; i++) {
    if (i >= uCount) break;
    float di = box(p, uRects[i], uRadii[i]);
    if (di < d) { d = di; rect = uRects[i]; radius = uRadii[i]; }
  }
  float cover = clamp(0.5 - d, 0.0, 1.0);
  if (cover <= 0.0) { gl_FragColor = sharp; return; }

  // Outward normal of the nearest card's edge.
  vec2 e = vec2(1.0, 0.0);
  vec2 n = normalize(vec2(
    box(p + e.xy, rect, radius) - box(p - e.xy, rect, radius),
    box(p + e.yx, rect, radius) - box(p - e.yx, rect, radius)) + 1e-5);
  // 1 at the rim, 0 once deeper than the bevel. Light from just past the edge
  // bends in across the bevel, the way a thick glass slab looks at its rim.
  float edge = 1.0 - clamp(-d / uBevel, 0.0, 1.0);
  vec2 bend = n * (edge * edge * uBend) / uSize;

  // Frosted in the middle, clearer at the rim so the bend reads.
  float spread = mix(uBlur, uBlur * 0.35, edge) / uSize.y;
  vec2 aspect = vec2(uSize.y / uSize.x, 1.0);
  vec3 colour = sampleSplit(vUv, bend);
  float alpha = texture2D(uSoft, vUv + bend).a;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982 + 0.39;
    vec2 o = vec2(cos(a), sin(a)) * aspect * spread;
    colour += sampleSplit(vUv + o, bend);
    alpha += texture2D(uSoft, vUv + o + bend).a;
  }
  colour /= 9.0;
  alpha /= 9.0;

  // A thin highlight along the edges that face the top-left light.
  float rim = smoothstep(uRim, 0.0, -d);
  float facing = max(0.0, dot(n, normalize(vec2(-0.45, 1.0))));
  float shine = rim * (0.35 + 0.65 * facing) * uShine;
  vec4 glass = vec4(colour * 1.35 + shine, max(alpha, shine));
  gl_FragColor = mix(sharp, glass, cover);
}`;

export function linkProgram(
  gl: WebGLRenderingContext,
  vertex: string,
  fragment: string,
) {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

function target(gl: WebGLRenderingContext) {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return {
    texture,
    framebuffer,
    width: 0,
    height: 0,
    size(width: number, height: number) {
      this.width = width;
      this.height = height;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        width,
        height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        texture,
        0,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
  };
}

export type Cards = { rects: Float32Array; radii: Float32Array; count: number };

export function createCards(): Cards {
  return {
    rects: new Float32Array(MAX_CARDS * 4),
    radii: new Float32Array(MAX_CARDS),
    count: 0,
  };
}

/**
 * Reads where the cards are, in canvas pixels with y up (WebGL's way round).
 * The canvas covers the window, so window coordinates map straight across.
 */
export function measureCards(
  root: ParentNode,
  ratio: number,
  height: number,
  cards: Cards,
) {
  cards.count = 0;
  for (const card of root.querySelectorAll<HTMLElement>(
    '[data-slot="card"]:not(.sleeve)',
  )) {
    if (cards.count === MAX_CARDS) break;
    const box = card.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) continue;
    const radius = parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0;
    cards.rects.set(
      [
        box.left * ratio,
        height - box.bottom * ratio,
        box.right * ratio,
        height - box.top * ratio,
      ],
      cards.count * 4,
    );
    cards.radii[cards.count] = Math.min(radius, box.width / 2, box.height / 2) * ratio;
    cards.count++;
  }
  return cards;
}

/** Null when the GPU can't do it; the cards then keep their CSS frost. */
export function createGlass(gl: WebGLRenderingContext) {
  const down = linkProgram(gl, quadVertex, downsampleFragment);
  const glass = linkProgram(gl, quadVertex, glassFragment);
  const quad = gl.createBuffer();
  if (!down || !glass || !quad) return null;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW,
  );
  const sharp = target(gl);
  const soft = target(gl);
  const at = (program: WebGLProgram, name: string) =>
    gl.getUniformLocation(program, name);
  const u = {
    source: at(down, "uSource"),
    texel: at(down, "uTexel"),
    sharp: at(glass, "uSharp"),
    soft: at(glass, "uSoft"),
    size: at(glass, "uSize"),
    rects: at(glass, "uRects"),
    radii: at(glass, "uRadii"),
    count: at(glass, "uCount"),
    bevel: at(glass, "uBevel"),
    bend: at(glass, "uBend"),
    blur: at(glass, "uBlur"),
    rim: at(glass, "uRim"),
    shine: at(glass, "uShine"),
  };

  function drawQuad() {
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return {
    resize(width: number, height: number) {
      sharp.size(width, height);
      soft.size(Math.max(1, width >> 2), Math.max(1, height >> 2));
    },
    /** Draw the orb after this; it lands off screen. */
    begin() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, sharp.framebuffer);
      gl.viewport(0, 0, sharp.width, sharp.height);
    },
    /** Copies the orb to the canvas, with glass inside the cards. */
    finish(cards: Cards, ratio: number, shine: number) {
      gl.disable(gl.BLEND);

      gl.bindFramebuffer(gl.FRAMEBUFFER, soft.framebuffer);
      gl.viewport(0, 0, soft.width, soft.height);
      gl.useProgram(down);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sharp.texture);
      gl.uniform1i(u.source, 0);
      gl.uniform2f(u.texel, 1 / sharp.width, 1 / sharp.height);
      drawQuad();

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, sharp.width, sharp.height);
      gl.useProgram(glass);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, soft.texture);
      gl.uniform1i(u.sharp, 0);
      gl.uniform1i(u.soft, 1);
      gl.uniform2f(u.size, sharp.width, sharp.height);
      gl.uniform4fv(u.rects, cards.rects);
      gl.uniform1fv(u.radii, cards.radii);
      gl.uniform1i(u.count, cards.count);
      gl.uniform1f(u.bevel, 36 * ratio);
      gl.uniform1f(u.bend, 44 * ratio);
      gl.uniform1f(u.blur, 7 * ratio);
      gl.uniform1f(u.rim, 1.5 * ratio);
      gl.uniform1f(u.shine, shine);
      drawQuad();

      gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.BLEND);
    },
    dispose() {
      for (const t of [sharp, soft]) {
        gl.deleteTexture(t.texture);
        gl.deleteFramebuffer(t.framebuffer);
      }
      gl.deleteBuffer(quad);
      gl.deleteProgram(down);
      gl.deleteProgram(glass);
    },
  };
}
