# //pipeline/comfy/automate_garments.py
import copy
import json
import shutil
import time
import urllib.request
from pathlib import Path

NODE_IDS = {
    "load_image_shape": "122",
    "load_image_texture": "350",
    "load_ref_glb": "360",
    "switch_lock_uv": "362",
    "save_albedo": "342",
    "save_roughness": "343",
    "save_normal": "344",
    "save_metallic": "355",
    "save_ao": "356",
    "save_glb": "322",
}


def upload_image_to_comfy(comfy_url: str, image_path: Path) -> str:
    """Upload a local image to ComfyUI input directory and return server filename."""
    if not image_path.is_file():
        raise FileNotFoundError(f"Reference image not found: {image_path}")

    boundary = "----WebKitFormBoundaryTrellis2AutoBatch"
    filename = image_path.name
    file_bytes = image_path.read_bytes()

    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="image"; filename="{filename}"\r\n'
        f"Content-Type: application/octet-stream\r\n\r\n"
    ).encode("utf-8") + file_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

    req = urllib.request.Request(
        f"{comfy_url}/upload/image",
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(req) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return data["name"]


def stage_glb_in_comfy_input(src_glb: Path, comfy_input_dir: Path, garment_id: str) -> str:
    """Copy a reference GLB into ComfyUI/input/batch_refs and return its relative path."""
    if not src_glb.is_file():
        raise FileNotFoundError(f"Reference GLB not found: {src_glb}")

    rel_path = Path("batch_refs") / f"{garment_id}.glb"
    dst_path = comfy_input_dir / rel_path
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_glb, dst_path)
    return rel_path.as_posix()


def queue_prompt(comfy_url: str, api_workflow: dict) -> str:
    """Send workflow prompt to ComfyUI and return prompt_id."""
    payload = json.dumps({"prompt": api_workflow}).encode("utf-8")
    req = urllib.request.Request(
        f"{comfy_url}/prompt",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return data["prompt_id"]


def wait_for_completion(comfy_url: str, prompt_id: str, poll_interval: float = 1.5) -> dict:
    """Wait until ComfyUI finishes executing prompt_id and return output dictionary."""
    while True:
        with urllib.request.urlopen(f"{comfy_url}/history/{prompt_id}") as resp:
            history = json.loads(resp.read().decode("utf-8"))
        if prompt_id in history:
            status = history[prompt_id].get("status", {})
            if status.get("status_str") == "error":
                raise RuntimeError(f"ComfyUI execution error on prompt {prompt_id}: {status}")
            return history[prompt_id].get("outputs", {})
        time.sleep(poll_interval)


def collect_comfy_output(comfy_output_dir: Path, node_output: dict, dst_path: Path) -> bool:
    """Copy first generated image or 3D file from ComfyUI output folder to dst_path."""
    items = (
        node_output.get("images")
        or node_output.get("3d")
        or node_output.get("files")
        or []
    )
    if not items:
        return False

    entry = items[0]
    subfolder = entry.get("subfolder", "")
    filename = entry["filename"]
    src_file = comfy_output_dir / subfolder / filename
    if not src_file.is_file():
        return False

    dst_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_file, dst_path)
    return True


def copy_preview_image(src_image: Path, target_dir: Path):
    """Copy the chosen preview image as preview.<ext> inside target_dir."""
    target_dir.mkdir(parents=True, exist_ok=True)
    for old_prev in target_dir.glob("preview.*"):
        old_prev.unlink()
    ext = src_image.suffix.lower() or ".png"
    shutil.copy2(src_image, target_dir / f"preview{ext}")


def write_variant_metadata(target_dir: Path, label: str, swatch: str):
    """Write or update material.json with UI label and swatch color."""
    meta_path = target_dir / "material.json"
    existing = {}
    if meta_path.is_file():
        with open(meta_path, "r", encoding="utf-8") as f:
            existing = json.load(f)

    existing["label"] = label
    existing["swatch"] = swatch
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(existing, f, indent=2, ensure_ascii=False)


def build_prompt_for_run(
    base_workflow: dict,
    shape_img_server: str,
    texture_img_server: str,
    lock_uv: bool,
    ref_glb_rel: str | None,
    output_prefix: str,
) -> dict:
    """Configure a deep copy of the API workflow for either base generation or UV-locked variant."""
    wf = copy.deepcopy(base_workflow)

    wf[NODE_IDS["load_image_shape"]]["inputs"]["image"] = shape_img_server
    wf[NODE_IDS["load_image_texture"]]["inputs"]["image"] = texture_img_server

    switch_id = NODE_IDS["switch_lock_uv"]
    if switch_id in wf:
        wf[switch_id]["inputs"]["switch"] = lock_uv

    ref_glb_id = NODE_IDS["load_ref_glb"]
    if ref_glb_id in wf and ref_glb_rel:
        wf[ref_glb_id]["inputs"]["model_file"] = ref_glb_rel

    prefix_map = {
        "save_albedo": "albedo",
        "save_roughness": "roughness",
        "save_normal": "normal",
        "save_metallic": "metallic",
        "save_ao": "ao",
        "save_glb": "model",
    }
    for key, suffix in prefix_map.items():
        nid = NODE_IDS.get(key)
        if nid and nid in wf and "filename_prefix" in wf[nid]["inputs"]:
            wf[nid]["inputs"]["filename_prefix"] = f"{output_prefix}/{suffix}"

    # Skip GLB export node when UVs are locked to an existing model
    glb_nid = NODE_IDS.get("save_glb")
    if lock_uv and glb_nid and glb_nid in wf:
        del wf[glb_nid]

    return wf

def write_garment_info_json(garment_dir: Path, garment_cfg: dict, default_var_id: str):
    """Write or update info.json at the garment root directory."""
    info_path = garment_dir / "info.json"
    existing = {}
    if info_path.is_file():
        with open(info_path, "r", encoding="utf-8") as f:
            existing = json.load(f)

    base_cfg = garment_cfg["base"]
    variants_meta = existing.get("variants", {})

    variants_meta[default_var_id] = {
        "label": base_cfg.get("label", default_var_id.replace("_", " ").title()),
        "swatch": base_cfg.get("swatch", "#f4f4f2"),
        **variants_meta.get(default_var_id, {}),
        **base_cfg.get("meta", {}),
    }

    for var in garment_cfg.get("variants", []):
        var_id = var["id"]
        variants_meta[var_id] = {
            "label": var.get("label", var_id.replace("_", " ").title()),
            "swatch": var.get("swatch", "#888888"),
            **variants_meta.get(var_id, {}),
            **var.get("meta", {}),
        }

    info_data = {
        "name": garment_cfg.get("name") or existing.get("name") or garment_cfg["id"].replace("_", " ").title(),
        "description": garment_cfg.get("description") or existing.get("description", ""),
        "defaultVariant": default_var_id,
        "slot": garment_cfg.get("slot") or existing.get("slot") or garment_cfg["category"],
        "layer": garment_cfg.get("layer", existing.get("layer", 2)),
        "defaultMaterial": {
            "roughnessFactor": 1.0,
            "metallicFactor": 1.0,
            "aoIntensity": 1.0,
            "normalScale": 1.0,
            **existing.get("defaultMaterial", {}),
            **garment_cfg.get("defaultMaterial", {}),
        },
        "variants": variants_meta,
    }

    with open(info_path, "w", encoding="utf-8") as f:
        json.dump(info_data, f, indent=2, ensure_ascii=False)


def run_automation(config_path: str = "pipeline/comfy/garments_config.json"):
    with open(config_path, "r", encoding="utf-8") as f:
        cfg = json.load(f)

    comfy_url = cfg.get("comfy_url", "http://127.0.0.1:8188").rstrip("/")
    comfy_input = Path(cfg.get("comfy_input_dir", "ComfyUI/input"))
    comfy_output = Path(cfg.get("comfy_output_dir", "ComfyUI/output"))
    models_root = Path(cfg.get("models_root", "public/models"))

    with open(cfg["api_workflow_path"], "r", encoding="utf-8") as f:
        base_workflow = json.load(f)

    for garment in cfg["garments"]:
        category = garment["category"]
        garment_id = garment["id"]
        garment_dir = models_root / category / garment_id
        garment_dir.mkdir(parents=True, exist_ok=True)

        base_cfg = garment["base"]
        default_var_id = base_cfg.get("id", "default")
        default_var_dir = garment_dir / default_var_id
        default_var_dir.mkdir(parents=True, exist_ok=True)

        # Write root info.json with metadata and defaultVariant pointer
        write_garment_info_json(garment_dir, garment, default_var_id)

        base_img_path = Path(base_cfg["image"])
        base_img_server = upload_image_to_comfy(comfy_url, base_img_path)
        copy_preview_image(base_img_path, default_var_dir)

        imported_model_str = garment.get("imported_model")
        has_imported_model = bool(imported_model_str)

        if has_imported_model:
            src_glb = Path(imported_model_str)
            shutil.copy2(src_glb, default_var_dir / "Garment.glb")
            ref_glb_rel = stage_glb_in_comfy_input(src_glb, comfy_input, garment_id)
            print(f"[INFO] Using imported model '{src_glb}' for '{category}/{garment_id}/{default_var_id}'.")
        else:
            ref_glb_rel = None

        # 1. Generate default variant folder (Garment.glb + all PBR maps + Preview)
        print(f"[RUN] {category}/{garment_id}/{default_var_id} -> default variant (lock_uv={has_imported_model})...")
        base_wf = build_prompt_for_run(
            base_workflow=base_workflow,
            shape_img_server=base_img_server,
            texture_img_server=base_img_server,
            lock_uv=has_imported_model,
            ref_glb_rel=ref_glb_rel,
            output_prefix=f"auto/{category}/{garment_id}/{default_var_id}",
        )
        base_prompt_id = queue_prompt(comfy_url, base_wf)
        base_outputs = wait_for_completion(comfy_url, base_prompt_id)

        for key, filename in [
            ("save_albedo", "Base.png"),
            ("save_roughness", "Roughness.png"),
            ("save_metallic", "Metallic.png"),
            ("save_normal", "Normal.png"),
            ("save_ao", "AO.png"),
        ]:
            nid = NODE_IDS[key]
            if nid in base_outputs:
                collect_comfy_output(comfy_output, base_outputs[nid], default_var_dir / filename)

        if not has_imported_model:
            glb_nid = NODE_IDS["save_glb"]
            generated_glb = default_var_dir / "Garment.glb"
            if glb_nid not in base_outputs or not collect_comfy_output(
                comfy_output, base_outputs[glb_nid], generated_glb
            ):
                raise RuntimeError(f"Failed to retrieve generated GLB for '{category}/{garment_id}/{default_var_id}'.")
            ref_glb_rel = stage_glb_in_comfy_input(generated_glb, comfy_input, garment_id)
            print(f"[OK] Generated base model and staged '{ref_glb_rel}' for UV-locked variants.")

        # 2. Generate secondary variant folders (only Base.png + Preview.<ext> for 2-file fast-path)
        for var in garment.get("variants", []):
            var_id = var["id"]
            var_dir = garment_dir / var_id
            var_img_path = Path(var["image"])
            var_img_server = upload_image_to_comfy(comfy_url, var_img_path)

            copy_preview_image(var_img_path, var_dir)

            print(f"[RUN] {category}/{garment_id}/{var_id} -> secondary variant (2-file fast-path)...")
            var_wf = build_prompt_for_run(
                base_workflow=base_workflow,
                shape_img_server=base_img_server,
                texture_img_server=var_img_server,
                lock_uv=True,
                ref_glb_rel=ref_glb_rel,
                output_prefix=f"auto/{category}/{garment_id}/{var_id}",
            )
            var_prompt_id = queue_prompt(comfy_url, var_wf)
            var_outputs = wait_for_completion(comfy_url, var_prompt_id)

            albedo_nid = NODE_IDS["save_albedo"]
            if albedo_nid in var_outputs:
                collect_comfy_output(comfy_output, var_outputs[albedo_nid], var_dir / "Base.png")

            print(f"[OK] Saved 2-file variant (Base.png + Preview) to '{var_dir}'.")


if __name__ == "__main__":
    run_automation("pipeline/comfy/garments_config.json")