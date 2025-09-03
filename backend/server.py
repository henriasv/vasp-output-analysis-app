#!/usr/bin/env python3
"""Simple server to browse and plot VASP SCF histories remotely.

Endpoints:
- GET /api/scan?pattern=... -> list of files with display path, full path, nions, scf
- GET /api/de?path=... -> per-file concatenated SCF steps and |dE| values

Also serves the static viewer under /app.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import List
from urllib.parse import unquote

from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

# Reuse parsing utilities from backend.scan
from .scan import (
    iter_paths,
    parse_file,
    get_display_path,
    get_last_wildcard_value,
)


app = FastAPI(title="VASP Viewer Server")


def _get_base_dir_from_env() -> Path | None:
    val = os.environ.get("VASP_BASE_DIR")
    if not val:
        return None
    try:
        return Path(val).expanduser().resolve()
    except Exception:
        return None


def _is_within(path: Path, base: Path) -> bool:
    try:
        return base in path.resolve().parents or path.resolve() == base
    except Exception:
        return False


# Set the allowed base directory, if provided
app.state.base_dir = _get_base_dir_from_env()


def _scan_loops_meta(path: Path) -> list[dict]:
    loops: list[dict] = []
    try:
        with path.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if __import__('re').search(r"entering\s+main\s+loop", line, __import__('re').IGNORECASE):
                    loops.append({"finished": False, "nonconv": False, "conv_marker": False})
                    continue
                if loops:
                    cur = loops[-1]
                    if any(p.search(line) for p in [
                        __import__('re').compile(r"\bdid\s+not\s+converge\b", __import__('re').IGNORECASE),
                        __import__('re').compile(r"\bnot\s+converged\b", __import__('re').IGNORECASE),
                        __import__('re').compile(r"reached\s+the\s+maximum\s+number\s+of\s+iterations", __import__('re').IGNORECASE),
                        __import__('re').compile(r"ZBRENT\s*:.*not\s+converged", __import__('re').IGNORECASE),
                        __import__('re').compile(r"RMM\s*:\s*DIVERGENCE", __import__('re').IGNORECASE),
                        __import__('re').compile(r"self-?consistency\s+was\s+not\s+achieved", __import__('re').IGNORECASE),
                        __import__('re').compile(r"\bNELM\b", __import__('re').IGNORECASE),
                    ]):
                        cur["nonconv"] = True
                    if any(p.search(line) for p in [
                        __import__('re').compile(r"\bconverged\b", __import__('re').IGNORECASE),
                        __import__('re').compile(r"EDIFF\s+is\s+reached", __import__('re').IGNORECASE),
                        __import__('re').compile(r"reached\s+required\s+accuracy", __import__('re').IGNORECASE),
                        __import__('re').compile(r"electronic\s+self-?consistency\s+reached", __import__('re').IGNORECASE),
                    ]):
                        cur["conv_marker"] = True
                    if not cur["finished"] and any(p.search(line) for p in [
                        __import__('re').compile(r"^\s*\d+\s+F=\s*[-+0-9.Ee]+", __import__('re').IGNORECASE),
                        __import__('re').compile(r"\bF=\s*[-+0-9.Ee]+\b", __import__('re').IGNORECASE),
                    ]):
                        cur["finished"] = True
    except Exception:
        return []
    return loops


@app.get("/")
def root() -> RedirectResponse:
    return RedirectResponse(url="/app/")


@app.get("/api/scan")
def api_scan(pattern: str = Query(..., description="Glob pattern for stdout files; absolute must be within base dir, relative is joined to base dir")) -> JSONResponse:
    base_dir: Path | None = getattr(app.state, "base_dir", None)
    if base_dir is None or not base_dir.exists():
        return JSONResponse({"error": "Server not configured with base directory. Set VASP_BASE_DIR or start with --base-dir."}, status_code=500)

    pat_path = Path(pattern)
    if pat_path.is_absolute():
        # Ensure the pattern stays within base_dir
        if not _is_within(pat_path, base_dir):
            return JSONResponse([], status_code=200)
        full_pattern = pat_path.as_posix()
    else:
        full_pattern = (base_dir / pattern).as_posix()

    paths = list(iter_paths(full_pattern))
    rows: List[dict] = []
    for p in paths:
        # Guard: ensure p within base_dir
        if not _is_within(p, base_dir):
            continue
        nions, scf, _loops = parse_file(p)
        try:
            st = p.stat()
            mtime = st.st_mtime
        except Exception:
            mtime = None
        try:
            rel = p.resolve().relative_to(base_dir)
            file_display = rel.as_posix()
        except Exception:
            file_display = p.name
        # Extract last wildcard match if possible
        try:
            wildcard = get_last_wildcard_value(full_pattern, p) or ''
        except Exception:
            wildcard = ''
        loops_meta = _scan_loops_meta(p)
        rows.append({
            "file_display": file_display,
            "file_full": str(p),
            "nions": nions,
            "scf_converged": scf,
            "mtime": mtime,
            "mtime_iso": None if mtime is None else __import__('datetime').datetime.fromtimestamp(mtime).isoformat(timespec='seconds'),
            "wildcard": wildcard,
            "loops_meta": loops_meta,
        })
    return JSONResponse(rows)


@app.get("/api/de")
def api_de(path: str = Query(..., description="Absolute path to stdout file (must be within base dir)")) -> JSONResponse:
    base_dir: Path | None = getattr(app.state, "base_dir", None)
    if base_dir is None or not base_dir.exists():
        return JSONResponse({"error": "Server not configured with base directory. Set VASP_BASE_DIR or start with --base-dir."}, status_code=500)
    full = Path(unquote(path)).resolve()
    if not _is_within(full, base_dir):
        return JSONResponse({"error": "path outside allowed base directory"}, status_code=403)
    if not full.is_file():
        return JSONResponse({"error": "file not found"}, status_code=404)
    _nions, _scf, loops_de = parse_file(full)
    xs: List[int] = []
    ys: List[float] = []
    offset = 0
    loop_boundaries: List[int] = []
    for arr in loops_de:
        if not arr:
            continue
        xs.extend([offset + j + 1 for j in range(len(arr))])
        ys.extend([abs(v) for v in arr])
        offset += len(arr)
        loop_boundaries.append(offset)
    # Locate INCAR files in the same directory
    def _find_incar_files(d: Path) -> dict:
        result = {"incar_pbe": None, "incar_r2": None, "incar_single": None}
        try:
            entries = {p.name.lower(): p for p in d.iterdir() if p.is_file()}
        except Exception:
            return result

        def read_limited(p: Path, limit: int = 20000) -> str:
            try:
                with p.open("r", encoding="utf-8", errors="replace") as f:
                    return f.read(limit)
            except Exception:
                return ""

        # Candidates (case-insensitive)
        pre_names = ["pre_converge_incar", "pre_converge.incar", "pre.incar"]
        r2_names = ["main.incar"]
        single_names = ["incar"]

        for name in pre_names:
            if name in entries:
                p = entries[name]
                result["incar_pbe"] = {"name": p.name, "content": read_limited(p)}
                break
        for name in r2_names:
            if name in entries:
                p = entries[name]
                result["incar_r2"] = {"name": p.name, "content": read_limited(p)}
                break
        if result["incar_pbe"] is None and result["incar_r2"] is None:
            for name in single_names:
                if name in entries:
                    p = entries[name]
                    result["incar_single"] = {"name": p.name, "content": read_limited(p)}
                    break
        return result

    incars = _find_incar_files(full.parent)

    # Also prepare quick OUTCAR force snapshots for color-delta (PBE vs r2)
    def _read_forces_quick(p: Path):
        try:
            txt = p.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            return None
        # Minimal parse of last POSITION+TOTAL-FORCE block
        lines = txt.splitlines()
        forces = []
        reading = False
        for i, line in enumerate(lines):
            if reading:
                if line.strip() == '' or 'total drift' in line.lower() or set(line.strip()) == {'-'}:
                    if forces:
                        out = forces
                    reading = False
                    continue
                parts = line.split()
                if len(parts) >= 6:
                    try:
                        fx, fy, fz = float(parts[3]), float(parts[4]), float(parts[5])
                    except Exception:
                        continue
                    forces.append([fx, fy, fz])
            if not reading and ('POSITION' in line or 'position' in line) and ('TOTAL-FORCE' in line or 'force' in line):
                reading = True
                forces = []
        return forces if forces else None

    dirpath = full.parent
    outcar_pre = None
    outcar_main = None
    try:
        entries = {p.name: p for p in dirpath.iterdir() if p.is_file()}
        outcar_pre = entries.get('pre_converge_OUTCAR') or entries.get('pre_converge.OUTCAR')
        outcar_main = entries.get('main.OUTCAR') or entries.get('OUTCAR')
    except Exception:
        pass
    forces_pre = _read_forces_quick(outcar_pre) if outcar_pre else None
    forces_main = _read_forces_quick(outcar_main) if outcar_main else None

    return JSONResponse({
        "file": str(full),
        "xs": xs,
        "ys_abs": ys,
        "loop_boundaries": loop_boundaries,
        "incar_pbe": incars.get("incar_pbe"),
        "incar_r2": incars.get("incar_r2"),
        "incar_single": incars.get("incar_single"),
        "forces_pre": forces_pre,
        "forces_main": forces_main,
    })


class OutcarFrame(BaseModel):
    positions: list[list[float]]
    forces: list[list[float]]
    symbols: list[str]


@app.get("/api/outcar")
def api_outcar(path: str = Query(..., description="Absolute path to stdout file; OUTCAR will be resolved in same directory"),
               role: str | None = Query(None, description="Optional role hint: 'pbe' or 'r2' to choose pre_converge_OUTCAR or main.OUTCAR if present"),
               expected_nions: int | None = Query(None, description="If provided, prefer OUTCAR whose NIONS matches this value"),
               max_atoms: int = Query(10000, description="Max atoms to return")) -> JSONResponse:
    base_dir: Path | None = getattr(app.state, "base_dir", None)
    if base_dir is None or not base_dir.exists():
        return JSONResponse({"error": "Server not configured with base directory. Set VASP_BASE_DIR or start with --base-dir."}, status_code=500)
    full = Path(unquote(path)).resolve()
    if not _is_within(full, base_dir):
        return JSONResponse({"error": "path outside allowed base directory"}, status_code=403)
    # Determine which OUTCAR-like file to use
    d = full.parent
    candidates: list[Path] = []
    try:
        entries = {p.name: p for p in d.iterdir() if p.is_file()}
    except Exception:
        entries = {}

    def _first_present(names: list[str]) -> Path | None:
        for nm in names:
            p = entries.get(nm)
            if p and p.is_file():
                return p
        return None

    chosen: Path | None = None
    role_lc = (role or '').strip().lower()
    order_default = ["OUTCAR", "main.OUTCAR", "pre_converge_OUTCAR", "pre_converge.OUTCAR"]
    order_pbe = ["pre_converge_OUTCAR", "pre_converge.OUTCAR", "OUTCAR", "main.OUTCAR"]
    order_r2 = ["main.OUTCAR", "OUTCAR", "pre_converge_OUTCAR", "pre_converge.OUTCAR"]
    order = order_default
    if role_lc == 'pbe':
        order = order_pbe
    elif role_lc == 'r2':
        order = order_r2

    # If expected_nions is provided, pick first candidate matching it
    def _nions_of(p: Path) -> int | None:
        try:
            with p.open('r', encoding='utf-8', errors='ignore') as f:
                for _ in range(400):
                    ln = f.readline()
                    if not ln:
                        break
                    m = __import__('re').search(r"NIONS\s*=\s*(\d+)", ln)
                    if m:
                        return int(m.group(1))
        except Exception:
            return None
        return None

    if expected_nions and expected_nions > 0:
        for nm in order:
            pth = entries.get(nm) or (d / nm)
            if pth.is_file():
                n = _nions_of(pth)
                if n == expected_nions:
                    chosen = pth
                    break

    if chosen is None:
        chosen = _first_present(order) or entries.get("OUTCAR") or (d / "OUTCAR")
    outcar = chosen
    if not outcar.is_file():
        return JSONResponse({"error": "OUTCAR not found"}, status_code=404)

    # Return full OUTCAR text; the frontend will parse with its robust parser
    try:
        text = outcar.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return JSONResponse({"error": "failed to read OUTCAR"}, status_code=500)
    return JSONResponse({"text": text, "name": outcar.name})


# Serve static app from the new frontend directory
static_dir = Path(__file__).resolve().parents[1] / "frontend"
app.mount("/app", StaticFiles(directory=static_dir.as_posix(), html=True), name="app")

# Serve the local vasp-outcar-viewer library for ESM imports in the browser
try:
    lib_dir = Path(__file__).parent.parent / "vasp-outcar-viewer"
    if lib_dir.exists():
        app.mount("/lib", StaticFiles(directory=lib_dir.as_posix(), html=False), name="lib")
except Exception:
    pass


def main() -> None:
    import argparse
    import uvicorn

    parser = argparse.ArgumentParser(description="Run VASP viewer server with directory sandboxing")
    parser.add_argument("--base-dir", required=True, help="Base directory to allow scanning/reading (sandbox root)")
    parser.add_argument("--host", default="127.0.0.1", help="Host to bind (default 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Port (default 8000)")
    args = parser.parse_args()

    os.environ["VASP_BASE_DIR"] = args.base_dir
    # Update already-created app state for this process
    app.state.base_dir = Path(args.base_dir).expanduser().resolve()
    uvicorn.run("vasp_output_analysis_app.backend.server:app", host=args.host, port=args.port, reload=False)


if __name__ == "__main__":
    main()


