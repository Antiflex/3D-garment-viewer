//src/engine/variantMaterialManager.js
import * as THREE from "three";

const textureLoader = new THREE.TextureLoader();
const textureCache = new Map();

function loadTexture(url, isSRGB = false) {
  if (!url) return Promise.resolve(null);
  const key = `${url}::${isSRGB ? "srgb" : "linear"}`;
  if (textureCache.has(key)) return Promise.resolve(textureCache.get(key));

  return new Promise((resolve) => {
    textureLoader.load(
      url,
      (tex) => {
        tex.flipY = false;
        tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.needsUpdate = true;
        textureCache.set(key, tex);
        resolve(tex);
      },
      undefined,
      () => resolve(null)
    );
  });
}

function findCaseInsensitiveFile(filesList, targetName) {
  if (!filesList) return null;
  const lowerTarget = targetName.toLowerCase();
  return filesList.find((f) => f.toLowerCase() === lowerTarget) || null;
}

/**
 * Resolve Garment.glb URL: uses defaultVariant folder immediately on fast-path,
 * or checks variant folder first if > 2 files exist.
 */
export function resolveGarmentModelUrl(baseModelsPath, garment, variant) {
  const defaultFolder = `${baseModelsPath}/${garment.folder}/${garment.defaultVariant}`;
  if (!variant || variant.isDefault || variant.fastPathTwoFiles) {
    return `${defaultFolder}/Garment.glb`;
  }
  const customGlb = findCaseInsensitiveFile(variant.files, "Garment.glb");
  return customGlb
    ? `${baseModelsPath}/${variant.folder}/${customGlb}`
    : `${defaultFolder}/Garment.glb`;
}

/**
 * Resolve all PBR texture URLs (Base.png, Metallic.png, Roughness.png, AO.png, Normal.png)
 * with fast-path optimization when variant folder contains only 2 files.
 */
export function resolveVariantTextureUrls(baseModelsPath, garment, variant) {
  const defaultFolder = `${baseModelsPath}/${garment.folder}/${garment.defaultVariant}`;
  const variantFolder = variant ? `${baseModelsPath}/${variant.folder}` : defaultFolder;

  // Fast-path: 2 files in variant folder = Base.png + Preview.*, everything else from defaultVariant
  if (variant && !variant.isDefault && variant.fastPathTwoFiles) {
    const baseFile = findCaseInsensitiveFile(variant.files, "Base.png") || "Base.png";
    return {
      base: `${variantFolder}/${baseFile}`,
      metallic: `${defaultFolder}/Metallic.png`,
      roughness: `${defaultFolder}/Roughness.png`,
      ao: `${defaultFolder}/AO.png`,
      normal: `${defaultFolder}/Normal.png`,
    };
  }

  const pickUrl = (filename) => {
    if (variant && !variant.isDefault) {
      const overrideFile = findCaseInsensitiveFile(variant.files, filename);
      if (overrideFile) return `${variantFolder}/${overrideFile}`;
    }
    const baseFile = findCaseInsensitiveFile(garment.defaultFiles, filename) || filename;
    return `${defaultFolder}/${baseFile}`;
  };

  return {
    base: pickUrl("Base.png"),
    metallic: pickUrl("Metallic.png"),
    roughness: pickUrl("Roughness.png"),
    ao: pickUrl("AO.png"),
    normal: pickUrl("Normal.png"),
  };
}

/**
 * Apply resolved PBR textures and scalar overrides to a loaded Garment.glb scene.
 */
export async function applyGarmentVariant(garmentRoot, baseModelsPath, garment, variant) {
  if (!garmentRoot || !garment) return;

  const matConfig = {
    roughnessFactor: 1.0,
    metallicFactor: 1.0,
    aoIntensity: 1.0,
    normalScale: 1.0,
    doubleSided: false,
    ...(garment.defaultMaterial || {}),
    ...(variant?.material || {}),
  };

  const urls = resolveVariantTextureUrls(baseModelsPath, garment, variant);

  const [baseTex, metallicTex, roughnessTex, aoTex, normalTex] = await Promise.all([
    loadTexture(urls.base, true),
    loadTexture(urls.metallic, false),
    loadTexture(urls.roughness, false),
    loadTexture(urls.ao, false),
    loadTexture(urls.normal, false),
  ]);

  garmentRoot.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const mat = child.material;

    if (baseTex) {
      mat.map = baseTex;
      mat.color.set("#ffffff");
    }
    if (metallicTex) mat.metalnessMap = metallicTex;
    if (roughnessTex) mat.roughnessMap = roughnessTex;
    if (normalTex) {
      mat.normalMap = normalTex;
      if (mat.normalScale) mat.normalScale.set(matConfig.normalScale, matConfig.normalScale);
    }
    if (aoTex) {
      if (!child.geometry.attributes.uv1 && child.geometry.attributes.uv) {
        child.geometry.setAttribute("uv1", child.geometry.attributes.uv);
      }
      mat.aoMap = aoTex;
      mat.aoMapIntensity = matConfig.aoIntensity;
    }

    mat.roughness = matConfig.roughnessFactor;
    mat.metalness = matConfig.metallicFactor;
    mat.side = matConfig.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    mat.needsUpdate = true;
  });
}

/**
 * Synchronize Blender Shape Keys (fit_male, fit_female, shrink_under) on Garment.glb.
 */
export function updateGarmentMorphs(garmentRoot, gender, isShrunkUnder = false) {
  if (!garmentRoot) return;

  garmentRoot.traverse((child) => {
    if (!child.isMesh || !child.morphTargetDictionary || !child.morphTargetInfluences) return;
    const dict = child.morphTargetDictionary;
    const inf = child.morphTargetInfluences;

    if ("fit_male" in dict) inf[dict["fit_male"]] = gender === "male" ? 1.0 : 0.0;
    if ("fit_female" in dict) inf[dict["fit_female"]] = gender === "female" ? 1.0 : 0.0;
    if ("shrink_under" in dict) inf[dict["shrink_under"]] = isShrunkUnder ? 1.0 : 0.0;
  });
}