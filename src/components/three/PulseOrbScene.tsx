import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Float } from '@react-three/drei';
import { SceneCanvas } from './SceneCanvas';
import { MOONSTONE, VANILLA, useThemeTokens } from './useThemeTokens';

/**
 * Financial Pulse orb. A custom GLSL material: 3D simplex noise displaces an icosphere,
 * with amplitude = turbulence (1 − health). A calm, glassy orb means healthy money; a
 * boiling, coral-tinted one means stress. Touch the surface and it ripples from that point.
 * Four orbit arcs around it encode the four factor scores (arc length = score / 25).
 */

const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const VERT = /* glsl */ `
uniform float uTime; uniform float uAmp; uniform float uFreq;
uniform vec3 uTouch; uniform float uRipple;
varying vec3 vNormal; varying vec3 vView; varying float vDisp;
${NOISE}
float field(vec3 p){
  float n = snoise(p*uFreq + vec3(uTime*0.35)) * uAmp;
  n += snoise(p*uFreq*2.3 - vec3(uTime*0.5)) * uAmp * 0.35;
  float d = distance(p, uTouch);
  n += sin(d*14.0 - uTime*9.0) * exp(-d*2.6) * uRipple * 0.12;
  return n;
}
void main(){
  vec3 p = position;
  float d = field(normalize(p));
  vec3 displaced = p + normal * d;
  // finite-difference normal so lighting follows the displaced surface
  vec3 t = normalize(cross(normal, vec3(0.0,1.0,0.0) + 0.0001));
  vec3 b = normalize(cross(normal, t));
  float e = 0.01;
  vec3 pt = normalize(p + t*e); vec3 pb = normalize(p + b*e);
  vec3 dt = pt + normal * field(pt) - displaced;
  vec3 db = pb + normal * field(pb) - displaced;
  vec3 n = normalize(cross(dt, db));
  if (dot(n, normal) < 0.0) n = -n;
  vDisp = d;
  vNormal = normalize(normalMatrix * n);
  vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform vec3 uA; uniform vec3 uB; uniform vec3 uAlert; uniform float uAlertMix; uniform float uTime;
varying vec3 vNormal; varying vec3 vView; varying float vDisp;
void main(){
  float fres = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.4);
  float band = smoothstep(-0.25, 0.35, vDisp + vNormal.y*0.25);
  vec3 base = mix(uA, uB, band);
  base = mix(base, uAlert, uAlertMix * smoothstep(0.0, 0.3, vDisp));
  vec3 L = normalize(vec3(0.4, 0.8, 0.6));
  float diff = max(dot(vNormal, L), 0.0);
  float spec = pow(max(dot(reflect(-L, vNormal), vView), 0.0), 28.0);
  vec3 col = base * (0.45 + 0.65*diff) + spec*0.55 + fres * mix(uB, vec3(1.0), 0.4) * 0.9;
  gl_FragColor = vec4(col, 1.0);
}`;

function Orb({ turbulence, alert }: { turbulence: number; alert: string }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAmp: { value: 0.06 },
      uFreq: { value: 1.6 },
      uTouch: { value: new THREE.Vector3(0, 0, 1) },
      uRipple: { value: 0 },
      uA: { value: new THREE.Color(MOONSTONE) },
      uB: { value: new THREE.Color(VANILLA) },
      uAlert: { value: new THREE.Color(alert) },
      uAlertMix: { value: 0 },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  uniforms.uAlert.value.set(alert);

  useFrame((state, dt) => {
    const u = uniforms;
    u.uTime.value += dt;
    // ease toward the data, so a score change visibly "settles" or "boils up"
    u.uAmp.value = THREE.MathUtils.damp(u.uAmp.value, 0.05 + turbulence * 0.38, 1.5, dt);
    u.uFreq.value = THREE.MathUtils.damp(u.uFreq.value, 1.2 + turbulence * 1.6, 1.5, dt);
    u.uAlertMix.value = THREE.MathUtils.damp(u.uAlertMix.value, Math.max(0, turbulence - 0.35) * 1.6, 1.5, dt);
    u.uRipple.value = THREE.MathUtils.damp(u.uRipple.value, 0, 1.4, dt);
    void state;
  });

  return (
    <Float speed={1.2} rotationIntensity={0.4} floatIntensity={0.6}>
      <mesh
        onPointerMove={(e) => {
          const local = e.object.worldToLocal(e.point.clone()).normalize();
          uniforms.uTouch.value.copy(local);
          uniforms.uRipple.value = Math.min(1.6, uniforms.uRipple.value + 0.08);
        }}
        onClick={() => (uniforms.uRipple.value = 2.2)}
      >
        <icosahedronGeometry args={[1.35, 64]} />
        <shaderMaterial ref={mat} vertexShader={VERT} fragmentShader={FRAG} uniforms={uniforms} />
      </mesh>
    </Float>
  );
}

function FactorArcs({ scores, color, track }: { scores: number[]; color: string; track: string }) {
  const group = useRef<THREE.Group>(null);
  const tilt = [0.35, -0.5, 1.1, -1.25];
  useFrame((s, dt) => {
    if (!group.current) return;
    group.current.children.forEach((c, i) => {
      c.rotation.z += dt * (0.12 + i * 0.05) * (i % 2 ? -1 : 1);
    });
    group.current.rotation.y = s.pointer.x * 0.3;
    group.current.rotation.x = -s.pointer.y * 0.2;
  });
  return (
    <group ref={group}>
      {scores.map((sc, i) => {
        const r = 1.75 + i * 0.16;
        const arc = Math.max(0.04, (sc / 25) * Math.PI * 2);
        return (
          <group key={i} rotation={[Math.PI / 2 + tilt[i] * 0.35, tilt[i], 0]}>
            <mesh>
              <torusGeometry args={[r, 0.006, 6, 160]} />
              <meshBasicMaterial color={track} transparent opacity={0.35} />
            </mesh>
            <mesh>
              <torusGeometry args={[r, 0.022, 10, 160, arc]} />
              <meshBasicMaterial color={color} toneMapped={false} />
            </mesh>
            <mesh position={[Math.cos(arc) * r, Math.sin(arc) * r, 0]}>
              <sphereGeometry args={[0.055, 16, 16]} />
              <meshBasicMaterial color={color} toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

export default function PulseOrbScene({ turbulence, scores }: { turbulence: number; scores: number[] }) {
  const t = useThemeTokens();
  return (
    <SceneCanvas camera={{ position: [0, 0, 9.2], fov: 36 }}>
      <Orb turbulence={turbulence} alert={t.theme === 'dark' ? '#f28b70' : '#d9734e'} />
      <FactorArcs scores={scores} color={t.theme === 'dark' ? VANILLA : '#1f5a69'} track={t.fg} />
    </SceneCanvas>
  );
}
