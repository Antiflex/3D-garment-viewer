# //pipeline/web/build_catalog_manifest.py
import json
from pathlib import Path

ALLOWED_EXTENSIONS = {".glb", ".webp", ".png", ".jpg", ".jpeg"}
PREVIEW_NAMES = ("preview.webp", "preview.png", "preview.jpg", "preview.jpeg")


def read_json_if_exists(json_path: Path) -> dict:
    if json_path.is_file():
        with open(json_path, "r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def list_asset_files(folder_path: Path) -> list[str]:
    if not folder_path.is_dir():
        return []
    return sorted(
        f.name
        for f in folder_path.iterdir()
        if f.is_file() and f.suffix.lower() in ALLOWED_EXTENSIONS
    )


def find_preview_file(files: list[str]) -> str | None:
    lower_map = {f.lower(): f for f in files}
    for candidate in PREVIEW_NAMES:
        if candidate in lower_map:
            return lower_map[candidate]
    return None


def build_catalog(models_dir: str = "public/models", output_catalog: str = "public/catalog.json"):
    models_root = Path(models_dir)
    if not models_root.is_dir():
        raise FileNotFoundError(f"Models directory not found: {models_root}")

    existing_catalog = read_json_if_exists(Path(output_catalog))
    base_models_url = existing_catalog.get("baseModelsPath", "./models")
    garments_list = []

    for category_dir in sorted(p for p in models_root.iterdir() if p.is_dir() and p.name != "avatars"):
        category_name = category_dir.name

        for garment_dir in sorted(p for p in category_dir.iterdir() if p.is_dir()):
            garment_id = garment_dir.name
            info = read_json_if_exists(garment_dir / "info.json")
            garment_rel_folder = f"{category_name}/{garment_id}"

            variant_dirs = sorted(p for p in garment_dir.iterdir() if p.is_dir())
            if not variant_dirs:
                print(f"[WARN] Skipping '{garment_rel_folder}': no variant subfolders found.")
                continue

            default_var_id = info.get("defaultVariant")
            if not default_var_id or not (garment_dir / default_var_id).is_dir():
                default_var_id = variant_dirs[0].name

            default_var_dir = garment_dir / default_var_id
            default_files = list_asset_files(default_var_dir)
            default_preview_file = find_preview_file(default_files)
            default_preview_url = (
                f"{base_models_url}/{garment_rel_folder}/{default_var_id}/{default_preview_file}"
                if default_preview_file
                else None
            )

            default_material = {
                "roughnessFactor": 1.0,
                "metallicFactor": 1.0,
                "aoIntensity": 1.0,
                "normalScale": 1.0,
                "doubleSided": False,
                **info.get("defaultMaterial", {}),
            }

            variants_list = []
            ordered_dirs = [default_var_dir] + [d for d in variant_dirs if d.name != default_var_id]

            for var_dir in ordered_dirs:
                var_id = var_dir.name
                is_default = var_id == default_var_id
                var_files = default_files if is_default else list_asset_files(var_dir)
                var_rel_folder = f"{garment_rel_folder}/{var_id}"
                fast_path_two_files = (not is_default) and (len(var_files) == 2)

                preview_file = find_preview_file(var_files)
                preview_url = (
                    f"{base_models_url}/{var_rel_folder}/{preview_file}"
                    if preview_file
                    else default_preview_url
                )

                variants_list.append(
                    {
                        "id": var_id,
                        "isDefault": is_default,
                        "label": var_id.replace("_", " ").title(),
                        "previewUrl": preview_url,
                        "folder": var_rel_folder,
                        "fastPathTwoFiles": fast_path_two_files,
                        "files": var_files,
                    }
                )

            garments_list.append(
                {
                    "id": garment_id,
                    "name": info.get("name") or garment_id.replace("_", " ").title(),
                    "description": info.get("description", ""),
                    "category": category_name,
                    "slot": info.get("slot") or category_name,
                    "layer": info.get("layer", 2),
                    "previewUrl": default_preview_url,
                    "folder": garment_rel_folder,
                    "defaultVariant": default_var_id,
                    "defaultFiles": default_files,
                    "defaultMaterial": default_material,
                    "variants": variants_list,
                }
            )

    catalog_data = {
        "baseModelsPath": base_models_url,
        "avatars": existing_catalog.get(
            "avatars",
            {
                "male": {"label": "Homme", "modelUrl": "./models/avatars/avatar_male.glb", "morphKey": "fit_male"},
                "female": {"label": "Femme", "modelUrl": "./models/avatars/avatar_female.glb", "morphKey": "fit_female"},
            },
        ),
        "garments": garments_list,
    }

    with open(output_catalog, "w", encoding="utf-8") as f:
        json.dump(catalog_data, f, indent=2, ensure_ascii=False)

    print(f"[OK] Indexed {len(garments_list)} garments into '{output_catalog}'.")


if __name__ == "__main__":
    build_catalog(models_dir="public/models", output_catalog="public/catalog.json")