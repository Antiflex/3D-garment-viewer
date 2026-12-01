//src/components/WardrobePrototype.jsx
import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { applyGarmentVariant, updateGarmentMorphs } from "../engine/variantMaterialManager";

export default function WardrobePrototype() {
  const mountRef = useRef(null);
  const sceneRef = useRef(null);
  const loadedModelsRef = useRef({ avatars: {}, garments: {} });

  const [catalog, setCatalog] = useState(null);
  const [gender, setGender] = useState("male");
  const [equipped, setEquipped] = useState({
    head: "toque_chef_01",
    torso: "jacket_chef_01",
    legs: "pants_chef_01",
  });
  const [selectedVariants, setSelectedVariants] = useState({
    toque_chef_01: "white_classic",
    jacket_chef_01: "white_piping",
    pants_chef_01: "houndstooth_bw",
  });

  // 1. Load catalog.json
  useEffect(() => {
    fetch("./catalog.json")
      .then((res) => res.json())
      .then((data) => setCatalog(data))
      .catch((err) => console.error("Failed to load catalog.json:", err));
  }, []);

  // 2. Initialize Three.js Scene
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#eef1f5");
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      38,
      container.clientWidth / container.clientHeight,
      0.05,
      20
    );
    camera.position.set(0, 1.15, 2.75);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.95, 0);
    controls.enableDamping = true;
    controls.update();

    // Studio 3-point lighting
    const hemiLight = new THREE.HemisphereLight("#ffffff", "#cfd6e0", 1.1);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight("#ffffff", 1.6);
    keyLight.position.set(1.8, 2.8, 2.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight("#dbe7ff", 0.7);
    rimLight.position.set(-2.0, 2.0, -2.0);
    scene.add(rimLight);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1.1, 48),
      new THREE.MeshStandardMaterial({ color: "#dfe4ec", roughness: 0.9 })
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", handleResize);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // 3. Load and sync Avatar & Garments whenever catalog, gender, equipped, or variants change
  useEffect(() => {
    if (!catalog || !sceneRef.current) return;
    const scene = sceneRef.current;
    const loader = new GLTFLoader();

    // Sync active avatar
    Object.entries(catalog.avatars).forEach(([key, avDef]) => {
      const cached = loadedModelsRef.current.avatars[key];
      if (cached) {
        cached.visible = key === gender;
      } else if (key === gender) {
        loader.load(avDef.modelUrl, (gltf) => {
          gltf.scene.visible = true;
          scene.add(gltf.scene);
          loadedModelsRef.current.avatars[key] = gltf.scene;
        });
      }
    });

    // Sync equipped garments
    const activeIds = new Set(Object.values(equipped).filter(Boolean));
    catalog.garments.forEach((gDef) => {
      const isEquipped = activeIds.has(gDef.id);
      const variantId = selectedVariants[gDef.id] || gDef.defaultVariant;
      const variantObj = gDef.variants.find((v) => v.id === variantId) || gDef.variants[0];

      const existing = loadedModelsRef.current.garments[gDef.id];
      if (existing) {
        existing.visible = isEquipped;
        if (isEquipped) {
          updateGarmentMorphs(existing, gender, false);
          applyGarmentVariant(existing, variantObj);
        }
      } else if (isEquipped) {
        loader.load(gDef.modelUrl, (gltf) => {
          const root = gltf.scene;
          root.visible = true;
          updateGarmentMorphs(root, gender, false);
          applyGarmentVariant(root, variantObj);
          scene.add(root);
          loadedModelsRef.current.garments[gDef.id] = root;
        });
      }
    });
  }, [catalog, gender, equipped, selectedVariants]);

  if (!catalog) {
    return <div style={{ padding: 24 }}>Chargement du catalogue 3D...</div>;
  }

  return (
    <div style={{ display: "flex", height: "100vh", fontFamily: "system-ui, sans-serif" }}>
      {/* 3D Viewport */}
      <div ref={mountRef} style={{ flex: 1, position: "relative" }} />

      {/* Right Control Panel */}
      <aside
        style={{
          width: 340,
          padding: 20,
          background: "#ffffff",
          borderLeft: "1px solid #e2e6ec",
          overflowY: "auto",
        }}
      >
        <h2 style={{ margin: "0 0 12px", fontSize: 18 }}>Configurateur Tenue 3D</h2>

        {/* Gender Switch (Morph Targets fit_male / fit_female) */}
        <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
          {["male", "female"].map((g) => (
            <button
              key={g}
              onClick={() => setGender(g)}
              style={{
                flex: 1,
                padding: "8px 12px",
                borderRadius: 6,
                border: gender === g ? "2px solid #111827" : "1px solid #d1d5db",
                background: gender === g ? "#111827" : "#f9fafb",
                color: gender === g ? "#ffffff" : "#111827",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {catalog.avatars[g].label}
            </button>
          ))}
        </div>

        {/* Garment Slots & Variants */}
        {catalog.garments.map((garment) => {
          const isEquipped = equipped[garment.slot] === garment.id;
          const activeVarId = selectedVariants[garment.id] || garment.defaultVariant;

          return (
            <div
              key={garment.id}
              style={{
                padding: 14,
                marginBottom: 14,
                borderRadius: 8,
                border: "1px solid #e5e7eb",
                background: isEquipped ? "#ffffff" : "#f9fafb",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>{garment.name}</strong>
                <input
                  type="checkbox"
                  checked={isEquipped}
                  onChange={(e) =>
                    setEquipped((prev) => ({
                      ...prev,
                      [garment.slot]: e.target.checked ? garment.id : null,
                    }))
                  }
                />
              </div>

              {isEquipped && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 6 }}>
                    Variantes ({garment.variants.some((v) => v.type === "pattern") ? "Motifs & Couleurs" : "Couleurs"})
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {garment.variants.map((variant) => {
                      const selected = variant.id === activeVarId;
                      return (
                        <button
                          key={variant.id}
                          title={variant.label}
                          onClick={() =>
                            setSelectedVariants((prev) => ({
                              ...prev,
                              [garment.id]: variant.id,
                            }))
                          }
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "5px 9px",
                            borderRadius: 6,
                            border: selected ? "2px solid #111827" : "1px solid #d1d5db",
                            background: selected ? "#f3f4f6" : "#ffffff",
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          <span
                            style={{
                              width: 14,
                              height: 14,
                              borderRadius: "50%",
                              border: "1px solid #9ca3af",
                              background:
                                variant.type === "pattern"
                                  ? "repeating-linear-gradient(45deg, #222 0 3px, #eee 3px 6px)"
                                  : variant.swatch,
                            }}
                          />
                          <span>{variant.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </aside>
    </div>
  );
}