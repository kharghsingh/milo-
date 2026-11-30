import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { RobotVisualState } from '../types';

interface MiloRobot3DProps {
  state: RobotVisualState;
  audioLevel?: number; // 0..1 when speaking
  compact?: boolean;
  className?: string;
  onClick?: () => void;
}

const STATE_META: Record<RobotVisualState, { label: string; coreHex: number; eyeHex: number; ringHex: number }> = {
  idle: { label: 'Ready', coreHex: 0x60a5fa, eyeHex: 0x93c5fd, ringHex: 0x7c3aed },
  listening: { label: 'Listening', coreHex: 0x38bdf8, eyeHex: 0x7dd3fc, ringHex: 0x3b82f6 },
  thinking: { label: 'Thinking', coreHex: 0xa78bfa, eyeHex: 0xc4b5fd, ringHex: 0x8b5cf6 },
  speaking: { label: 'Speaking', coreHex: 0x818cf8, eyeHex: 0xbfdbfe, ringHex: 0x6366f1 },
  executing: { label: 'Working', coreHex: 0x2dd4bf, eyeHex: 0x99f6e4, ringHex: 0x38bdf8 },
  waiting_permission: { label: 'Waiting for Permission', coreHex: 0xf59e0b, eyeHex: 0xfde68a, ringHex: 0xfbbf24 },
  problem_detected: { label: 'Problem Detected', coreHex: 0xf97316, eyeHex: 0xfdba74, ringHex: 0xf43f5e },
  recovering: { label: 'Recovering', coreHex: 0xc084fc, eyeHex: 0xe9d5ff, ringHex: 0x38bdf8 },
  completed: { label: 'Done', coreHex: 0x34d399, eyeHex: 0xa7f3d0, ringHex: 0x10b981 },
  interrupted: { label: 'Interrupted', coreHex: 0xfbbf24, eyeHex: 0xfef08a, ringHex: 0x38bdf8 },
  error: { label: 'Attention', coreHex: 0xfb7185, eyeHex: 0xfecdd3, ringHex: 0xf43f5e },
};

export const MiloRobot3D: React.FC<MiloRobot3DProps> = ({
  state,
  audioLevel = 0,
  compact = false,
  className = '',
  onClick,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<RobotVisualState>(state);
  const audioLevelRef = useRef<number>(audioLevel);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const completedBoostRef = useRef<number>(0);
  const [webglFallback, setWebglFallback] = useState(false);

  useEffect(() => {
    if (state === 'completed' && stateRef.current !== 'completed') {
      completedBoostRef.current = 1;
    }
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    audioLevelRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglFallback(true);
      return;
    }

    const gl = renderer.getContext();
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = debugExt ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || '') : '';
    const isSoftwareGl = /llvmpipe|swiftshader|software/i.test(rendererName);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = false;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.72;

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 40);
    camera.position.set(0, 0.35, 5.15);

    const handleResize = () => {
      const w = Math.max(container.clientWidth, 120);
      const h = Math.max(container.clientHeight, 120);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    handleResize();

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    // Lighting — subtle blue, purple, violet rim + cool fill
    const ambient = new THREE.HemisphereLight(0xa5b4fc, 0x0f172a, 0.85);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xe0e7ff, 2.1);
    keyLight.position.set(2.8, 3.6, 4.2);
    scene.add(keyLight);

    const violetRim = new THREE.PointLight(0x7c3aed, 6.5, 14, 1.5);
    violetRim.position.set(-2.6, 1.5, -1.8);
    scene.add(violetRim);

    const blueRim = new THREE.PointLight(0x3b82f6, 5.5, 14, 1.5);
    blueRim.position.set(2.7, 0.4, -1.5);
    scene.add(blueRim);

    const coreLight = new THREE.PointLight(0x60a5fa, 3.2, 6, 1.8);
    coreLight.position.set(0, -0.35, 1.4);
    scene.add(coreLight);

    // Materials
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.32,
      roughness: 0.24,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({
      color: 0x1e223d,
      metalness: 0.65,
      roughness: 0.28,
    });
    const visorMat = new THREE.MeshPhysicalMaterial({
      color: 0x090b18,
      metalness: 0.15,
      roughness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      emissive: 0x60a5fa,
      emissiveIntensity: 2.3,
      roughness: 0.15,
    });
    const mouthMat = new THREE.MeshStandardMaterial({
      color: 0xc4b5fd,
      emissive: 0x818cf8,
      emissiveIntensity: 2.0,
      roughness: 0.2,
    });
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x60a5fa,
      emissive: 0x3b82f6,
      emissiveIntensity: 2.6,
      roughness: 0.15,
    });
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x8b5cf6,
      emissive: 0x7c3aed,
      emissiveIntensity: 1.8,
      metalness: 0.5,
      roughness: 0.2,
    });

    // Composite Robot Hierarchy
    const robotRoot = new THREE.Group();
    scene.add(robotRoot);

    // 1. Head Group
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.58, 0);
    robotRoot.add(headGroup);

    const craniumGeo = new THREE.SphereGeometry(0.84, 40, 32);
    craniumGeo.scale(1.12, 0.94, 0.96);
    const cranium = new THREE.Mesh(craniumGeo, shellMat);
    headGroup.add(cranium);

    const visorBezelGeo = new THREE.SphereGeometry(0.79, 36, 28);
    visorBezelGeo.scale(1.06, 0.72, 0.78);
    const visorBezel = new THREE.Mesh(visorBezelGeo, darkTrimMat);
    visorBezel.position.set(0, -0.02, 0.26);
    headGroup.add(visorBezel);

    const visorGeo = new THREE.SphereGeometry(0.75, 36, 28);
    visorGeo.scale(1.02, 0.65, 0.75);
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, -0.02, 0.31);
    headGroup.add(visor);

    // 2. Expressive Eyes
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 0.05, 0.85);
    headGroup.add(eyesGroup);

    const eyeGeo = new THREE.CapsuleGeometry(0.085, 0.11, 8, 16);
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.27, 0, 0);
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.27, 0, 0);
    eyesGroup.add(leftEye, rightEye);

    // 3. Speaking / Waveform Mouth (5 smooth bars inside visor)
    const mouthGroup = new THREE.Group();
    mouthGroup.position.set(0, -0.22, 0.83);
    headGroup.add(mouthGroup);

    const mouthBars: THREE.Mesh[] = [];
    const barGeo = new THREE.CapsuleGeometry(0.022, 0.04, 4, 8);
    for (let i = 0; i < 5; i++) {
      const bar = new THREE.Mesh(barGeo, mouthMat);
      bar.position.set((i - 2) * 0.082, 0, -Math.abs(i - 2) * 0.015);
      mouthGroup.add(bar);
      mouthBars.push(bar);
    }

    // 4. Side Ear Pods & Glowing Halos
    const earGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.16, 24);
    earGeo.rotateZ(Math.PI / 2);
    const leftEar = new THREE.Mesh(earGeo, darkTrimMat);
    leftEar.position.set(-0.92, 0.02, 0.02);
    const rightEar = new THREE.Mesh(earGeo, darkTrimMat);
    rightEar.position.set(0.92, 0.02, 0.02);
    headGroup.add(leftEar, rightEar);

    const earRingGeo = new THREE.TorusGeometry(0.15, 0.024, 12, 28);
    earRingGeo.rotateY(Math.PI / 2);
    const leftEarRing = new THREE.Mesh(earRingGeo, ringMat);
    leftEarRing.position.set(-1.01, 0.02, 0.02);
    const rightEarRing = new THREE.Mesh(earRingGeo, ringMat);
    rightEarRing.position.set(1.01, 0.02, 0.02);
    headGroup.add(leftEarRing, rightEarRing);

    // 5. Top Antenna
    const antennaStem = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 0.34, 12), darkTrimMat);
    antennaStem.position.set(0, 0.88, -0.04);
    const antennaOrb = new THREE.Mesh(new THREE.SphereGeometry(0.085, 20, 16), coreMat);
    antennaOrb.position.set(0, 1.09, -0.04);
    headGroup.add(antennaStem, antennaOrb);

    // 6. Neck + Compact Rounded Torso
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.24, 20), darkTrimMat);
    neck.position.set(0, -0.17, 0);
    robotRoot.add(neck);

    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, -0.68, 0);
    robotRoot.add(torsoGroup);

    const torsoGeo = new THREE.SphereGeometry(0.64, 36, 28);
    torsoGeo.scale(0.96, 1.06, 0.78);
    const torso = new THREE.Mesh(torsoGeo, shellMat);
    torsoGroup.add(torso);

    const chestPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 28), darkTrimMat);
    chestPlate.rotation.x = Math.PI / 2;
    chestPlate.position.set(0, 0.08, 0.48);
    torsoGroup.add(chestPlate);

    const chestCoreRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 12, 32), coreMat);
    chestCoreRing.position.set(0, 0.08, 0.525);
    torsoGroup.add(chestCoreRing);

    const chestCoreOrb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 20, 16), coreMat);
    chestCoreOrb.position.set(0, 0.08, 0.51);
    torsoGroup.add(chestCoreOrb);

    // 7. Floating Rounded Hands / Arms
    const armGeo = new THREE.CapsuleGeometry(0.13, 0.26, 8, 16);
    const leftArm = new THREE.Mesh(armGeo, shellMat);
    leftArm.position.set(-0.84, -0.68, 0.08);
    leftArm.rotation.z = 0.25;
    const rightArm = new THREE.Mesh(armGeo, shellMat);
    rightArm.position.set(0.84, -0.68, 0.08);
    rightArm.rotation.z = -0.25;
    robotRoot.add(leftArm, rightArm);

    // 8. Orbiting Holographic Halo Ring
    const haloRing = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.018, 10, 64), ringMat);
    haloRing.rotation.x = Math.PI * 0.44;
    haloRing.position.set(0, -0.58, 0);
    robotRoot.add(haloRing);

    // 9. Subtle Ambient Energy Dust Particles
    const particleCount = 24;
    const pPositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      const a = (i / particleCount) * Math.PI * 2;
      const r = 1.45 + (i % 3) * 0.28;
      pPositions[i * 3] = Math.cos(a) * r;
      pPositions[i * 3 + 1] = -0.7 + ((i * 0.37) % 2.1);
      pPositions[i * 3 + 2] = Math.sin(a) * r;
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    const particleMat = new THREE.PointsMaterial({
      color: 0x93c5fd,
      size: 0.045,
      transparent: true,
      opacity: 0.65,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    scene.add(particles);

    // Pointer tracking
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      pointerRef.current.x = THREE.MathUtils.clamp(nx, -1, 1);
      pointerRef.current.y = THREE.MathUtils.clamp(ny, -1, 1);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    // WebGL context loss guard
    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Pre-allocated colors for zero-GC animation loop
    const targetCoreColor = new THREE.Color();
    const targetEyeColor = new THREE.Color();
    const targetRingColor = new THREE.Color();

    let animId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let nextBlinkAt = 2.4;
    let blinkAmount = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;

      if (!contextLost) {
        const st = stateRef.current;
        const meta = STATE_META[st];
        const amp = Math.min(1, Math.max(0, audioLevelRef.current));

        targetCoreColor.setHex(meta.coreHex);
        targetEyeColor.setHex(meta.eyeHex);
        targetRingColor.setHex(meta.ringHex);

        coreMat.color.lerp(targetCoreColor, 1 - Math.exp(-dt * 7));
        coreMat.emissive.lerp(targetCoreColor, 1 - Math.exp(-dt * 7));
        eyeMat.color.lerp(targetEyeColor, 1 - Math.exp(-dt * 7));
        eyeMat.emissive.lerp(targetEyeColor, 1 - Math.exp(-dt * 7));
        ringMat.color.lerp(targetRingColor, 1 - Math.exp(-dt * 7));
        ringMat.emissive.lerp(targetRingColor, 1 - Math.exp(-dt * 7));
        coreLight.color.lerp(targetCoreColor, 1 - Math.exp(-dt * 6));

        // Blinking schedule
        if (elapsed > nextBlinkAt) {
          blinkAmount = 1;
          nextBlinkAt = elapsed + 2.6 + Math.random() * 2.8;
        }
        blinkAmount = THREE.MathUtils.damp(blinkAmount, 0, 18, dt);

        // Hover & state motion
        const hoverSpeed =
          st === 'executing' || st === 'recovering' ? 3.2 : st === 'thinking' ? 2.2 : 1.5;
        const hoverAmp = st === 'completed' ? 0.14 : 0.075;
        const baseY = st === 'completed' ? 0.09 * Math.sin(elapsed * 5) : 0;
        if (completedBoostRef.current > 0.01) {
          completedBoostRef.current = THREE.MathUtils.damp(completedBoostRef.current, 0, 3.2, dt);
        }

        robotRoot.position.y = Math.sin(elapsed * hoverSpeed) * hoverAmp + baseY + completedBoostRef.current * 0.22;

        // Gaze & head pose per state
        let targetHeadX = -pointerRef.current.y * 0.16;
        let targetHeadY = pointerRef.current.x * 0.24;
        let targetHeadZ = 0;

        if (st === 'listening') {
          targetHeadX -= 0.08;
          targetHeadZ = 0.06;
        } else if (st === 'thinking') {
          targetHeadX = -0.14 + Math.sin(elapsed * 1.4) * 0.05;
          targetHeadY = 0.22 * Math.sin(elapsed * 0.9);
          targetHeadZ = -0.1;
        } else if (st === 'speaking') {
          targetHeadX += Math.sin(elapsed * 5.2) * (0.04 + amp * 0.08);
          targetHeadY += Math.cos(elapsed * 2.4) * 0.06;
        } else if (st === 'executing') {
          targetHeadX = 0.08;
          targetHeadY = Math.sin(elapsed * 3.4) * 0.16;
        } else if (st === 'waiting_permission') {
          targetHeadX = -0.06;
          targetHeadZ = 0.12;
        } else if (st === 'problem_detected') {
          targetHeadZ = Math.sin(elapsed * 8) * 0.08;
          targetHeadX = 0.05;
        } else if (st === 'recovering') {
          targetHeadX = -0.09;
          targetHeadY = Math.sin(elapsed * 4.2) * 0.2;
          targetHeadZ = -0.07;
        } else if (st === 'interrupted') {
          targetHeadX = -0.1;
          targetHeadZ = 0.1;
        } else if (st === 'error') {
          targetHeadZ = Math.sin(elapsed * 10) * 0.09;
          targetHeadX = 0.06;
        }

        headGroup.rotation.x = THREE.MathUtils.damp(headGroup.rotation.x, targetHeadX, 7, dt);
        headGroup.rotation.y = THREE.MathUtils.damp(headGroup.rotation.y, targetHeadY, 7, dt);
        headGroup.rotation.z = THREE.MathUtils.damp(headGroup.rotation.z, targetHeadZ, 7, dt);

        // Eyes scale for blinking / happy / listening / interrupted
        const eyeScaleY =
          st === 'completed'
            ? 0.55
            : st === 'listening' || st === 'interrupted' || st === 'waiting_permission'
              ? Math.max(0.12, (1 - blinkAmount * 0.88) * 1.18)
              : Math.max(0.08, 1 - blinkAmount * 0.92);
        leftEye.scale.y = eyeScaleY;
        rightEye.scale.y = eyeScaleY;
        eyesGroup.position.x = THREE.MathUtils.damp(eyesGroup.position.x, pointerRef.current.x * 0.04, 8, dt);

        // Mouth waveform bars
        for (let i = 0; i < mouthBars.length; i++) {
          const bar = mouthBars[i];
          let targetScaleY = 0.28;
          if (st === 'speaking') {
            const wave = Math.abs(Math.sin(elapsed * 12 + i * 1.15));
            const speechDrive = Math.max(amp, 0.28);
            targetScaleY = 0.45 + wave * speechDrive * 2.4;
          } else if (st === 'listening') {
            targetScaleY = 0.35 + 0.35 * Math.abs(Math.sin(elapsed * 5 + i * 0.7));
          } else if (st === 'waiting_permission') {
            targetScaleY = i === 1 || i === 3 ? 0.52 : 0.3;
          } else if (st === 'recovering') {
            targetScaleY = 0.4 + 0.65 * Math.abs(Math.sin(elapsed * 8 + i * 0.8));
          } else if (st === 'problem_detected') {
            targetScaleY = i === 2 ? 0.8 : 0.25;
          } else if (st === 'interrupted') {
            targetScaleY = 0.32;
          } else if (st === 'thinking' || st === 'executing') {
            targetScaleY = 0.3 + 0.45 * Math.max(0, Math.sin(elapsed * 6 - i * 0.9));
          } else if (st === 'completed') {
            targetScaleY = i === 0 || i === 4 ? 0.55 : 0.3;
          } else if (st === 'error') {
            targetScaleY = i === 2 ? 0.7 : 0.25;
          }
          bar.scale.y = THREE.MathUtils.damp(bar.scale.y, targetScaleY, 16, dt);
        }

        // Arms gestures
        const leftArmTargetY =
          st === 'listening' || st === 'waiting_permission'
            ? -0.52
            : st === 'completed'
              ? -0.35 + Math.sin(elapsed * 7) * 0.08
              : st === 'speaking'
                ? -0.62 + Math.sin(elapsed * 4.5) * (0.04 + amp * 0.08)
                : st === 'executing' || st === 'recovering'
                  ? -0.58 + Math.sin(elapsed * 8) * 0.08
                  : -0.68 + Math.sin(elapsed * 1.8) * 0.03;
        const rightArmTargetY =
          st === 'listening' || st === 'waiting_permission'
            ? -0.52
            : st === 'completed'
              ? -0.35 + Math.cos(elapsed * 7) * 0.08
              : st === 'speaking'
                ? -0.62 + Math.cos(elapsed * 4.5) * (0.04 + amp * 0.08)
                : st === 'executing' || st === 'recovering'
                  ? -0.58 + Math.cos(elapsed * 8) * 0.08
                  : -0.68 + Math.cos(elapsed * 1.8) * 0.03;

        leftArm.position.y = THREE.MathUtils.damp(leftArm.position.y, leftArmTargetY, 7, dt);
        rightArm.position.y = THREE.MathUtils.damp(rightArm.position.y, rightArmTargetY, 7, dt);

        // Halo & particles rotation
        const haloSpeed =
          st === 'executing' || st === 'recovering'
            ? 2.8
            : st === 'thinking'
              ? 1.8
              : st === 'listening' || st === 'waiting_permission'
                ? 1.2
                : 0.45;
        haloRing.rotation.z += dt * haloSpeed;
        haloRing.rotation.y = Math.sin(elapsed * 0.8) * 0.18;
        particles.rotation.y += dt * 0.18;

        // Core & ear intensity pulse
        const pulse =
          st === 'listening' || st === 'waiting_permission'
            ? 2.6 + Math.sin(elapsed * 6) * 0.9
            : st === 'speaking'
              ? 2.2 + amp * 2.1
              : st === 'thinking' || st === 'executing' || st === 'recovering'
                ? 2.2 + Math.sin(elapsed * 5) * 0.7
                : 1.8 + Math.sin(elapsed * 2) * 0.3;
        coreMat.emissiveIntensity = pulse;
        ringMat.emissiveIntensity = st === 'listening' || st === 'waiting_permission' ? 2.6 : 1.6;
        mouthMat.emissiveIntensity = st === 'speaking' ? 2.4 + amp * 1.5 : 1.5;

        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        window.setTimeout(() => {
          animId = requestAnimationFrame(tick);
        }, 32);
      } else {
        animId = requestAnimationFrame(tick);
      }
    };

    animId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      pmrem.dispose();
      envTarget.dispose();
      craniumGeo.dispose();
      visorBezelGeo.dispose();
      visorGeo.dispose();
      eyeGeo.dispose();
      barGeo.dispose();
      earGeo.dispose();
      earRingGeo.dispose();
      torsoGeo.dispose();
      armGeo.dispose();
      particleGeo.dispose();
      shellMat.dispose();
      darkTrimMat.dispose();
      visorMat.dispose();
      eyeMat.dispose();
      mouthMat.dispose();
      coreMat.dispose();
      ringMat.dispose();
      particleMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (webglFallback) {
    // Graceful animated vector fallback only if browser lacks WebGL
    return (
      <div
        onClick={onClick}
        className={`relative flex items-center justify-center select-none ${onClick ? 'cursor-pointer' : ''} ${className}`}
      >
        <svg viewBox="0 0 180 180" className={compact ? 'w-14 h-14' : 'w-44 h-44'}>
          <defs>
            <radialGradient id="miloOrb" cx="50%" cy="40%" r="60%">
              <stop offset="0%" stopColor="#93C5FD" />
              <stop offset="60%" stopColor="#7C3AED" />
              <stop offset="100%" stopColor="#1E1B4B" />
            </radialGradient>
          </defs>
          <circle cx="90" cy="90" r="68" fill="url(#miloOrb)" opacity="0.25" />
          <rect x="42" y="42" width="96" height="74" rx="34" fill="#E2E8F0" />
          <rect x="52" y="54" width="76" height="44" rx="20" fill="#090B18" />
          <circle cx="72" cy="74" r="6" fill="#93C5FD" />
          <circle cx="108" cy="74" r="6" fill="#93C5FD" />
          <rect x="74" y="88" width="32" height={state === 'speaking' ? 7 : 3} rx="2" fill="#A78BFA" />
        </svg>
      </div>
    );
  }

  return (
    <div
      onClick={onClick}
      className={`relative select-none ${onClick ? 'cursor-pointer' : ''} ${className}`}
      aria-label={`MILO 3D Assistant (${STATE_META[state].label})`}
    >
      <div ref={mountRef} className="w-full h-full" />
    </div>
  );
};
