//src/engine/variantMaterialManager.js
import * as THREE from "three";

const textureLoader = new THREE.TextureLoader();
const textureCache = new Map();
const originalMaps = new WeakMap();

/**
 * Generate a lightweight procedural pattern texture on an offscreen canvas
 * when a pattern variant texture has not been baked yet.
 */
function createProceduralFallbackPattern(patternType = "stripes") {
  const cacheKey = `__fallback_${patternType}`;
  if (textureCache.has(cacheKey)) {
    return textureCache.get(cacheKey);
  }

  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (patternType === "houndstooth") {
    ctx.fillStyle = "#e8e8e8";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#222428";
    const step = 32;
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        if (((x + y) / step) % 2 === 0) {
          ctx.fillRect(x, y, step, step);
          ctx.beginPath();
          ctx.moveTo(x + step, y);
          ctx.lineTo(x + step * 1.5, y);
          ctx.lineTo(x + step, y + step * 0.5);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  } else {
    // Classic chef pinstripe fallback
    ctx.fillStyle = "#262b33";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#d5dae0";
    for (let x = 0; x < size; x += 24) {
      ctx.fillRect(x, 0, 4, size);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  textureCache.set(cacheKey, tex);
  return tex;
}

function loadGltfTexture(url) {
  if (textureCache.has(url)) {
    return Promise.resolve(textureCache.get(url));
  }
  return new Promise((resolve, reject) => {
    textureLoader.load(
      url,
      (tex) => {
        tex.flipY = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        textureCache.set(url, tex);
        resolve(tex);
      },
      undefined,
      (err) => reject(err)
    );
  });
}

/**
 * Apply a color or pattern variant to all garment meshes inside a loaded GLTF scene.
 */
export async function applyGarmentVariant(garmentRoot, variant) {
  if (!garmentRoot || !variant) return;

  const meshes = [];
  garmentRoot.traverse((child) => {
    if (child.isMesh && child.material) {
      meshes.push(child);
    }
  });

  // Cache original baseColor map from TRELLIS.2/Blender export on first run
  for (const mesh of meshes) {
    const mat = mesh.material;
    if (!originalMaps.has(mat)) {
      originalMaps.set(mat, mat.map || null);
    }
  }

  let resolvedMap = null;
  if (variant.type === "pattern") {
    const mapUrl = variant.textures?.map;
    if (mapUrl && !variant.pendingTexture) {
      try {
        resolvedMap = await loadGltfTexture(mapUrl);
      } catch {
        resolvedMap = createProceduralFallbackPattern(variant.swatchPattern);
      }
    } else if (mapUrl) {
      // Attempt loading real texture first; fall back silently to procedural pattern
      try {
        resolvedMap = await loadGltfTexture(mapUrl);
      } catch {
        resolvedMap = createProceduralFallbackPattern(variant.swatchPattern);
      }
    } else {
      resolvedMap = createProceduralFallbackPattern(variant.swatchPattern);
    }
  }

  for (const mesh of meshes) {
    const mat = mesh.material;
    if (variant.type === "pattern" && resolvedMap) {
      mat.map = resolvedMap;
      mat.color.set(variant.tint || "#ffffff");
    } else {
      mat.map = originalMaps.get(mat) || null;
      mat.color.set(variant.tint || "#ffffff");
    }

    if (typeof variant.roughness === "number") {
      mat.roughness = variant.roughness;
    }
    mat.needsUpdate = true;
  }
}

/**
 * Synchronize Blender-generated Morph Targets (fit_male, fit_female, shrink_under)
 * on a garment mesh according to active gender and layering state.
 */
export function updateGarmentMorphs(garmentRoot, gender, isShrunkUnder = false) {
  if (!garmentRoot) return;

  garmentRoot.traverse((child) => {
    if (!child.isMesh || !child.morphTargetDictionary || !child.morphTargetInfluences) {
      return;
    }
    const dict = child.morphTargetDictionary;
    const inf = child.morphTargetInfluences;

    if ("fit_male" in dict) {
      inf[dict["fit_male"]] = gender === "male" ? 1.0 : 0.0;
    }
    if ("fit_female" in dict) {
      inf[dict["fit_female"]] = gender === "female" ? 1.0 : 0.0;
    }
    if ("shrink_under" in dict) {
      inf[dict["shrink_under"]] = isShrunkUnder ? 1.0 : 0.0;
    }
  });
}