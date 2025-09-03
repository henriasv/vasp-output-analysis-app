#!/usr/bin/env python3
"""Scan VASP stdout files and extract NIONS and SCF convergence.

Usage:
  vasp_scan.py "path/glob/**/*.out" --csv

Outputs a CSV with columns: file,nions,scf_converged
"""

from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path
from typing import Iterable, List, Optional, Tuple
import glob as _glob
import re
import numpy as np
import json


NIONS_PATTERNS: List[re.Pattern[str]] = [
    # Typical OUTCAR/stdout header
    re.compile(r"\bNIONS\s*=\s*(\d+)\b", re.IGNORECASE),
    re.compile(r"\bnumber\s+of\s+ions[^0-9]*(\d+)\b", re.IGNORECASE),
    # POSCAR found :  7 types and     314 ions
    re.compile(r"types\s+and\s+(\d+)\s+ions\b", re.IGNORECASE),
]

# "ions per type" line e.g. "ions per type = 64 64 32"
IONS_PER_TYPE_PATTERN = re.compile(r"ions\s+per\s+type\s*=\s*([0-9\s\t]+)", re.IGNORECASE)

# Common indicators of SCF convergence in VASP outputs
SCF_CONV_PATTERNS_ANY: List[re.Pattern[str]] = [
    re.compile(r"\bconverged\b", re.IGNORECASE),
    re.compile(r"EDIFF\s+is\s+reached", re.IGNORECASE),
    re.compile(r"reached\s+required\s+accuracy", re.IGNORECASE),
    re.compile(r"electronic\s+self-?consistency\s+reached", re.IGNORECASE),
]

# Lines that indicate non-convergence or abort
SCF_NONCONV_PATTERNS_ANY: List[re.Pattern[str]] = [
    re.compile(r"\bdid\s+not\s+converge\b", re.IGNORECASE),
    re.compile(r"\bnot\s+converged\b", re.IGNORECASE),
    re.compile(r"reached\s+the\s+maximum\s+number\s+of\s+iterations", re.IGNORECASE),
    re.compile(r"ZBRENT\s*:.*not\s+converged", re.IGNORECASE),
    re.compile(r"RMM\s*:\s*DIVERGENCE", re.IGNORECASE),
    # The electronic self-consistency was not achieved in the given number of steps (NELM).
    re.compile(r"self-?consistency\s+was\s+not\s+achieved", re.IGNORECASE),
    re.compile(r"\bNELM\b", re.IGNORECASE),
]

# Indicators that the ionic step finished and a final energy line was printed
FINISHED_PATTERNS_ANY: List[re.Pattern[str]] = [
    # e.g. "  1 F= -.17454118E+04 E0= ..."
    re.compile(r"^\s*\d+\s+F=\s*[-+0-9.Ee]+", re.IGNORECASE),
    re.compile(r"\bF=\s*[-+0-9.Ee]+\b", re.IGNORECASE),
]


def iter_paths(pattern: str) -> Iterable[Path]:
    """Yield files matching the glob pattern (recursively if ** is used)."""
    for p in sorted(_glob.glob(pattern, recursive=True)):
        path = Path(p)
        if path.is_file():
            yield path


def _glob_to_regex_with_captures(pattern: str) -> re.Pattern[str]:
    """Convert a glob pattern to a regex with capturing groups for wildcards.

    - '*' becomes '([^/]*)' (captures one path segment part)
    - '**' becomes '(.*)' (captures across path separators)
    - '?' becomes '([^/])'
    Other characters are escaped appropriately.
    """
    out: List[str] = []
    i = 0
    while i < len(pattern):
        c = pattern[i]
        if c == '*':
            if i + 1 < len(pattern) and pattern[i + 1] == '*':
                out.append('(.*)')
                i += 2
            else:
                out.append('([^/]*)')
                i += 1
        elif c == '?':
            out.append('([^/])')
            i += 1
        elif c in '.^$+(){}|':
            out.append('\\' + c)
            i += 1
        elif c == '[':
            # Treat as literal '[' to avoid complex class handling
            out.append('\\[')
            i += 1
        elif c == ']':
            out.append('\\]')
            i += 1
        else:
            out.append(c)
            i += 1
    regex = '^' + ''.join(out) + '$'
    return re.compile(regex)


def get_last_wildcard_value(pattern: str, path: Path) -> Optional[str]:
    """Return the substring captured by the last wildcard in the glob pattern."""
    rx = _glob_to_regex_with_captures(pattern)
    m = rx.match(path.as_posix())
    if not m:
        return None
    if m.lastindex is None or m.lastindex < 1:
        return None
    return m.group(m.lastindex)


def _fixed_dir_prefix(pattern: str) -> str:
    """Return the fixed directory prefix of a glob pattern before any wildcard.

    Ensures the returned prefix ends at a path separator ('/') if present.
    If no directory part exists before the first wildcard, returns ''.
    """
    i = 0
    while i < len(pattern):
        c = pattern[i]
        if c in '*?[':
            break
        i += 1
    prefix = pattern[:i]
    j = prefix.rfind('/')
    if j == -1:
        return ''
    return prefix[: j + 1]


def get_display_path(pattern: str, path: Path) -> str:
    """Trim the path to only the portion matched by the glob (remove common fixed prefix)."""
    base = _fixed_dir_prefix(pattern)
    posix_path = path.as_posix()
    if base and posix_path.startswith(base):
        return posix_path[len(base):]
    return posix_path


def parse_file(path: Path) -> Tuple[Optional[int], Optional[str], List[List[float]]]:
    """Parse a VASP stdout-like file for NIONS and SCF convergence.

    Returns (nions, scf_converged, loops_de). `None` if not found.
    """
    try:
        # Large files: read in chunks line-by-line
        nions: Optional[int] = None
        # Track individual SCF loops; each starts at 'entering main loop'
        loops: List[dict] = []

        with path.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                # NIONS detection
                if nions is None:
                    for pat in NIONS_PATTERNS:
                        m = pat.search(line)
                        if m:
                            try:
                                nions = int(m.group(1))
                            except ValueError:
                                nions = None
                            break
                    if nions is None:
                        m2 = IONS_PER_TYPE_PATTERN.search(line)
                        if m2:
                            try:
                                nums = [int(x) for x in m2.group(1).split() if x.strip().isdigit()]
                                if nums:
                                    nions = sum(nums)
                            except Exception:
                                nions = None

                # Start of a new SCF loop
                if re.search(r"entering\s+main\s+loop", line, re.IGNORECASE):
                    loops.append({"finished": False, "nonconv": False, "conv_marker": False, "de": []})
                    continue

                # Update current loop state if any loop is active
                if loops:
                    cur = loops[-1]
                    if any(p.search(line) for p in SCF_NONCONV_PATTERNS_ANY):
                        cur["nonconv"] = True
                    if any(p.search(line) for p in SCF_CONV_PATTERNS_ANY):
                        cur["conv_marker"] = True
                    if not cur["finished"] and any(p.search(line) for p in FINISHED_PATTERNS_ANY):
                        cur["finished"] = True

                    # Capture per-iteration dE from DAV/RMM lines
                    m_iter = re.match(r"^\s*(DAV|RMM|SDA|CGA):\s*(\d+)\s+(.*)$", line)
                    if m_iter:
                        rest = m_iter.group(3)
                        toks = rest.split()
                        # Typical format: energy dE d eps ... -> take toks[1] as dE
                        if len(toks) >= 2:
                            try:
                                de_val = float(toks[1])
                                cur["de"].append(de_val)
                            except Exception:
                                pass

        # Require at least two finished loops (preconv + final). Only final loop's
        # non-convergence determines True/False. Otherwise report N/A.
        scf_converged: Optional[str]
        if len(loops) >= 2 and loops[-2]["finished"] and loops[-1]["finished"]:
            scf_converged = "False" if loops[-1]["nonconv"] else "True"
        else:
            scf_converged = "N/A"

        loops_de: List[List[float]] = [lp.get("de", []) for lp in loops]
        return nions, scf_converged, loops_de
    except Exception:
        return None, None, []


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Scan VASP outputs for NIONS, SCF convergence, and optionally plot dE history.")
    parser.add_argument("pattern", help="Glob pattern for files (quote to avoid shell expansion)")
    parser.add_argument("--csv", action="store_true", help="Print CSV output")
    parser.add_argument("--sep", default=",", help="CSV separator (default: ,)")
    parser.add_argument("--debug", action="store_true", help="Print debug info about matches")
    parser.add_argument("--plot", action="store_true", help="Save a dE vs SCF step plot per file")
    parser.add_argument("--plot-dir", default=None, help="Directory to save plots (default: scripts/plots next to this script)")
    parser.add_argument("--json-out", default=None, help="Write full results (including loops_de) to JSON file")
    parser.add_argument("--json-pretty", action="store_true", help="Pretty-print JSON output")
    args = parser.parse_args(argv)

    paths = list(iter_paths(args.pattern))
    if args.debug:
        print(f"Matched files: {len(paths)}", file=sys.stderr)
        for p in paths[:5]:
            print(f"  {p}", file=sys.stderr)
    if len(paths) == 0:
        print(f"No files matched pattern: {args.pattern}", file=sys.stderr)
        return 1

    rows = []
    for path in paths:
        nions, scf, loops_de = parse_file(path)
        key_str = get_last_wildcard_value(args.pattern, path)
        key_num: Optional[int] = None
        if key_str is not None and re.fullmatch(r"[-+]?\d+", key_str):
            try:
                key_num = int(key_str)
            except Exception:
                key_num = None
        rows.append({
            "file": get_display_path(args.pattern, path),
            "nions": nions if nions is not None else "",
            "scf_converged": scf if scf is not None else "N/A",
            "_sort_key_str": key_str or "",
            "_sort_key_num": key_num,
            "_loops_de": loops_de,
        })

    # Sort by the last '*' capture from the glob; prefer numeric if available
    rows.sort(key=lambda r: (r["_sort_key_num"] is None, r["_sort_key_num"] if r["_sort_key_num"] is not None else r["_sort_key_str"]))

    if args.csv:
        writer = csv.DictWriter(sys.stdout, fieldnames=["file", "nions", "scf_converged"], delimiter=args.sep)
        writer.writeheader()
        for r in rows:
            writer.writerow({k: r[k] for k in ["file", "nions", "scf_converged"]})
    else:
        for r in rows:
            print(f"{r['file']}\tnions={r['nions']}\tscf_converged={r['scf_converged']}")

    # Optional JSON export for front-end apps
    if args.json_out:
        export_rows = []
        for r in rows:
            export_rows.append({
                "file": r["file"],
                "nions": int(r["nions"]) if isinstance(r["nions"], int) or (isinstance(r["nions"], str) and r["nions"].isdigit()) else None,
                "scf_converged": r["scf_converged"],
                "loops_de": r.get("_loops_de", []),
                "loop_lengths": [len(lst) for lst in r.get("_loops_de", [])],
            })
        out_path = Path(args.json_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with out_path.open("w", encoding="utf-8") as jf:
            if args.json_pretty:
                json.dump(export_rows, jf, ensure_ascii=False, indent=2)
            else:
                json.dump(export_rows, jf, ensure_ascii=False)

    # Optional plotting of dE vs concatenated SCF step (combined figure)
    if args.plot:
        try:
            import matplotlib
            matplotlib.use('Agg')
            import matplotlib.pyplot as plt
        except Exception as e:
            print(f"Plotting requested but matplotlib not available: {e}", file=sys.stderr)
            return 2

        fig, ax = plt.subplots(figsize=(8, 5))
        plotted = 0
        for r in rows:
            loops_de: List[List[float]] = r.get("_loops_de", [])  # type: ignore[assignment]
            if not loops_de:
                continue

            # Build concatenated x and y
            xs: List[int] = []
            ys_vals: List[float] = []
            offset = 0
            for de_list in loops_de:
                if not de_list:
                    continue
                xs.extend([offset + j + 1 for j in range(len(de_list))])
                ys_vals.extend(de_list)
                offset += len(de_list)

            if not xs:
                continue

            ys_arr = np.asarray(ys_vals)
            final_abs_de = float(np.abs(ys_arr[-1]))
            label = r['file'] if final_abs_de > 1e-6 else "_nolegend_"
            ax.plot(xs, np.abs(ys_arr), lw=1.0, alpha=0.7, label=label)
            plotted += 1

        if plotted > 0:
            ax.set_xlabel('SCF step (concatenated)')
            ax.set_ylabel('|dE|')
            ax.set_xscale('log')
            ax.set_yscale('log')
            ax.grid(True, ls=':', alpha=0.4)
            ax.legend(loc='best', frameon=False)

            # Determine output path (single combined figure)
            if args.plot_dir:
                out_dir = Path(args.plot_dir)
            else:
                out_dir = Path(__file__).parent / "plots"
            out_dir.mkdir(parents=True, exist_ok=True)
            out_file = out_dir / "scf_de_all.png"

            fig.tight_layout()
            fig.savefig(out_file.as_posix(), dpi=150)
            plt.close(fig)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())


