"use client";

import { Suspense, useMemo } from "react";
import { Canvas } from "@react-three/fiber";
import { Center, ContactShadows, OrbitControls, useGLTF } from "@react-three/drei";

function LoadedModel({ url }: { url: string }) {
  const gltf = useGLTF(url);
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  return <Center><primitive object={scene} /></Center>;
}

export default function WhiteBlockModelViewer({ url }: { url: string }) {
  return <div className="whiteblock-model-canvas" aria-label="可旋转的白模三维预览">
    <Canvas camera={{ position: [7, 6, 8], fov: 42 }} shadows dpr={[1, 1.5]}>
      <color attach="background" args={["#111b25"]} />
      <ambientLight intensity={1.7} />
      <directionalLight position={[6, 10, 7]} intensity={2.2} castShadow />
      <Suspense fallback={null}><LoadedModel url={url} /><ContactShadows position={[0, -1.2, 0]} opacity={0.35} scale={12} blur={2.5} /></Suspense>
      <OrbitControls makeDefault enableDamping minDistance={2} maxDistance={40} />
      <gridHelper args={[20, 20, "#345064", "#263a49"]} />
    </Canvas>
    <span className="whiteblock-viewer-hint">拖动旋转 · 滚轮缩放 · 右键平移</span>
  </div>;
}
