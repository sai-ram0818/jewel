"""Diamond weight estimator."""
from __future__ import annotations

from ..errors import bad_request

# Standard trade formulas: carats = L x W x depth x factor (mm).
FACTORS = {
    "round": 0.0061, "oval": 0.0062, "pear": 0.00615, "marquise": 0.00565, "heart": 0.0059,
    "emerald": 0.0080, "princess": 0.0080, "radiant": 0.0081, "cushion": 0.00815, "asscher": 0.0080,
    "baguette": 0.00915, "trilliant": 0.0057,
}


def estimate_carats(shape: str, length, width, depth, girdle=None, correction_pct=None) -> dict:
    """carats = base area x effective depth x factor, then x (1 + correction %).
    Effective depth = depth + girdle thickness (depth is taken as measured without the girdle).
    Round stones use the mean diameter squared as the area."""
    factor = FACTORS.get(shape)
    if not factor:
        raise bad_request(f"Unknown shape. Use one of: {', '.join(FACTORS)}")
    L = length or 0
    W = width or L
    D = depth or 0
    if not (L > 0) or not (D > 0):
        raise bad_request("Diameter (or length) and depth in millimetres are required")
    g = girdle or 0
    pct = correction_pct or 0
    if g < 0 or g > D:
        raise bad_request("Girdle thickness must be between 0 and the depth")
    if not -50 <= pct <= 50:
        raise bad_request("Correction must be between -50% and 50%")
    base = ((L + W) / 2) ** 2 if shape == "round" else L * W
    raw = base * (D + g) * factor
    carats = raw * (1 + pct / 100)
    return {"shape": shape, "length_mm": L, "width_mm": W, "depth_mm": D, "girdle_mm": g, "correction_pct": pct,
            "factor": factor, "carats": round(carats, 3), "carats_display": f"{round(carats, 2):.2f} Carats"}
