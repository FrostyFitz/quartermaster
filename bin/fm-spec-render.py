#!/usr/bin/env python3
"""fm-spec-render.py - render an Excalidraw scene as a plain SVG image.

Usage: fm-spec-render.py <scene.excalidraw> <out.svg>

GitHub shows images but cannot draw Excalidraw, so `fm-spec.sh comment` renders every spec
drawing with this and attaches the SVG to the issue. It reads the same JSON the deck page does:
full elements the deck saved, or the "skeleton" elements a worker writes by hand (docs/specs.md,
"Diagrams"), where an arrow's start/end name shapes and a label sits on a shape or arrow.
It draws rectangle, diamond, ellipse, arrow, line, text and freedraw cleanly (not hand-drawn) and
needs only the Python standard library. Images, frames and embeds are skipped.
"""
import json
import math
import re
import sys
from xml.sax.saxutils import escape

PAD = 24
FONT = "Excalifont, Virgil, 'Segoe Print', 'Comic Sans MS', 'Helvetica Neue', Arial, sans-serif"
COLOR = re.compile(r"^[#a-zA-Z0-9(),.% ]{1,40}$")
NOFILL = 'fill="none"'
SHAPES = ("rectangle", "diamond", "ellipse")


def num(e, k, d=0.0):
    v = e.get(k)
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else d


def color(v, d):
    return v if isinstance(v, str) and COLOR.match(v) else d


def text_size(text, fs):
    lines = text.split("\n")
    return max(len(l) for l in lines) * fs * 0.6, len(lines) * fs * 1.25


def label_of(e, texts):
    """The label text and font size of a shape or arrow: skeleton `label`, else a bound text element."""
    lab = e.get("label")
    if isinstance(lab, dict) and isinstance(lab.get("text"), str) and lab["text"]:
        return lab["text"], num(lab, "fontSize", 20)
    t = texts.get(e.get("id"))
    return (t["text"], num(t, "fontSize", 20)) if t else (None, 20)


def box_of(e, texts):
    """x, y, w, h of a shape; a skeleton shape without a size is sized to its label."""
    w, h = num(e, "width"), num(e, "height")
    if not (w and h):
        t, fs = label_of(e, texts)
        tw, th = text_size(t or " ", fs)
        w, h = w or tw + 40, h or th + 30
    return num(e, "x"), num(e, "y"), w, h


def clip(box, kind, toward):
    """Where the line from a shape's centre to `toward` leaves the shape."""
    x, y, w, h = box
    cx, cy = x + w / 2, y + h / 2
    dx, dy = toward[0] - cx, toward[1] - cy
    if not (dx or dy):
        return cx, cy
    if kind == "ellipse":
        k = 1 / math.sqrt((dx / (w / 2)) ** 2 + (dy / (h / 2)) ** 2)
    elif kind == "diamond":
        k = 1 / (abs(dx) / (w / 2) + abs(dy) / (h / 2))
    else:
        k = min((w / 2) / abs(dx) if dx else 1e9, (h / 2) / abs(dy) if dy else 1e9)
    return cx + dx * k, cy + dy * k


def path_points(e, shapes, boxes):
    """An arrow or line's points in scene coordinates; skeleton arrows are routed between the shapes they name."""
    x, y = num(e, "x"), num(e, "y")
    pts = e.get("points")
    if isinstance(pts, list) and len(pts) >= 2 and all(isinstance(p, list) and len(p) >= 2 for p in pts):
        return [(x + num({"v": p[0]}, "v"), y + num({"v": p[1]}, "v")) for p in pts]
    a, b = (x, y), (x + num(e, "width"), y + num(e, "height"))

    def bound(end):
        v = e.get(end)
        return v.get("id") if isinstance(v, dict) else None

    s, t = bound("start"), bound("end")
    sc = tc = None
    if s in boxes:
        sc = (boxes[s][0] + boxes[s][2] / 2, boxes[s][1] + boxes[s][3] / 2)
    if t in boxes:
        tc = (boxes[t][0] + boxes[t][2] / 2, boxes[t][1] + boxes[t][3] / 2)
    if sc and tc:
        a, b = clip(boxes[s], shapes[s], tc), clip(boxes[t], shapes[t], sc)
    elif sc:
        a = clip(boxes[s], shapes[s], b)
    elif tc:
        b = clip(boxes[t], shapes[t], a)
    return [a, b]


def render(scene):
    els = [e for e in scene.get("elements", []) if isinstance(e, dict) and not e.get("isDeleted")]
    texts = {e["containerId"]: e for e in els if e.get("type") == "text" and isinstance(e.get("text"), str) and e.get("containerId")}
    shapes = {e["id"]: e["type"] for e in els if e.get("type") in SHAPES and "id" in e}
    boxes = {e["id"]: box_of(e, texts) for e in els if e.get("id") in shapes}
    out, xs, ys = [], [], []

    def grow(x, y):
        xs.append(x)
        ys.append(y)

    def style(e, fill=False):
        sw = num(e, "strokeWidth", 2)
        s = f'stroke="{color(e.get("strokeColor"), "#1e1e1e")}" stroke-width="{sw:g}"'
        dash = {"dashed": "8 8", "dotted": "2 6"}.get(e.get("strokeStyle"))
        if dash:
            s += f' stroke-dasharray="{dash}"'
        bg = color(e.get("backgroundColor"), "transparent")
        s += f' fill="{bg if fill and bg != "transparent" else "none"}"'
        if fill and bg != "transparent" and e.get("fillStyle", "solid") != "solid":
            s += ' fill-opacity="0.5"'
        op = num(e, "opacity", 100)
        if op < 100:
            s += f' opacity="{op / 100:g}"'
        return s + ' stroke-linecap="round" stroke-linejoin="round"'

    def text(t, fs, cx, y, anchor, col, halo=False):
        lines = t.split("\n")
        lh = fs * 1.25
        extra = ' stroke="#ffffff" stroke-width="5" paint-order="stroke"' if halo else ""
        spans = "".join(f'<tspan x="{cx:.1f}" dy="{0 if i == 0 else lh:.1f}">{escape(l) or " "}</tspan>' for i, l in enumerate(lines))
        w, h = text_size(t, fs)
        left = cx - (w / 2 if anchor == "middle" else w if anchor == "end" else 0)
        grow(left, y)
        grow(left + w, y + h)
        return f'<text y="{y:.1f}" font-family="{FONT}" font-size="{fs:g}" text-anchor="{anchor}" fill="{col}"{extra}>{spans}</text>'

    for e in els:
        kind = e.get("type")
        rot = num(e, "angle")
        if kind in SHAPES:
            x, y, w, h = boxes[e["id"]]
            grow(x, y)
            grow(x + w, y + h)
            if kind == "rectangle":
                r = min(32, 0.25 * min(w, h)) if e.get("roundness") else 0
                g = f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{r:.1f}" {style(e, True)}/>'
            elif kind == "ellipse":
                g = f'<ellipse cx="{x + w / 2:.1f}" cy="{y + h / 2:.1f}" rx="{w / 2:.1f}" ry="{h / 2:.1f}" {style(e, True)}/>'
            else:
                g = f'<polygon points="{x + w / 2:.1f},{y:.1f} {x + w:.1f},{y + h / 2:.1f} {x + w / 2:.1f},{y + h:.1f} {x:.1f},{y + h / 2:.1f}" {style(e, True)}/>'
            t, fs = label_of(e, texts)
            if t:
                th = len(t.split("\n")) * fs * 1.25
                g += text(t, fs, x + w / 2, y + (h - th) / 2 + fs * 0.95, "middle", color(e.get("strokeColor"), "#1e1e1e"))
            if rot:
                g = f'<g transform="rotate({math.degrees(rot):.2f} {x + w / 2:.1f} {y + h / 2:.1f})">{g}</g>'
            out.append(g)
        elif kind in ("arrow", "line"):
            pts = path_points(e, shapes, boxes)
            for p in pts:
                grow(*p)
            g = f'<polyline points="{" ".join(f"{px:.1f},{py:.1f}" for px, py in pts)}" {style(e)}/>'
            heads = []
            if kind == "arrow":
                heads = [(e.get("endArrowhead", "arrow"), pts[-1], pts[-2]), (e.get("startArrowhead"), pts[0], pts[1])]
            for head, tip, frm in heads:
                if not head:
                    continue
                ang = math.atan2(tip[1] - frm[1], tip[0] - frm[0])
                n = 16 + 2 * num(e, "strokeWidth", 2)
                p1 = (tip[0] - n * math.cos(ang - 0.45), tip[1] - n * math.sin(ang - 0.45))
                p2 = (tip[0] - n * math.cos(ang + 0.45), tip[1] - n * math.sin(ang + 0.45))
                tag, fillhead = ("polygon", f'fill="{color(e.get("strokeColor"), "#1e1e1e")}"') if head == "triangle" else ("polyline", NOFILL)
                g += f'<{tag} points="{p1[0]:.1f},{p1[1]:.1f} {tip[0]:.1f},{tip[1]:.1f} {p2[0]:.1f},{p2[1]:.1f}" {style(e).replace(NOFILL, fillhead)}/>'
            t, fs = label_of(e, texts)
            if t:
                m = pts[len(pts) // 2] if len(pts) % 2 else ((pts[len(pts) // 2 - 1][0] + pts[len(pts) // 2][0]) / 2, (pts[len(pts) // 2 - 1][1] + pts[len(pts) // 2][1]) / 2)
                th = len(t.split("\n")) * fs * 1.25
                g += text(t, fs, m[0], m[1] - th / 2 + fs * 0.95, "middle", color(e.get("strokeColor"), "#1e1e1e"), halo=True)
            out.append(g)
        elif kind == "freedraw":
            x, y = num(e, "x"), num(e, "y")
            pts = [(x + num({"v": p[0]}, "v"), y + num({"v": p[1]}, "v")) for p in e.get("points", []) if isinstance(p, list) and len(p) >= 2]
            if len(pts) < 2:
                continue
            for p in pts:
                grow(*p)
            d = f"M{pts[0][0]:.1f},{pts[0][1]:.1f}"
            for a, b in zip(pts[1:], pts[2:] + [pts[-1]]):
                d += f" Q{a[0]:.1f},{a[1]:.1f} {(a[0] + b[0]) / 2:.1f},{(a[1] + b[1]) / 2:.1f}"
            out.append(f'<path d="{d}" {style(e)}/>')
        elif kind == "text" and not e.get("containerId") and isinstance(e.get("text"), str):
            fs = num(e, "fontSize", 20)
            align = {"center": "middle", "right": "end"}.get(e.get("textAlign"), "start")
            tw, _ = text_size(e["text"], fs)
            w = num(e, "width", tw)
            x = num(e, "x") + (w / 2 if align == "middle" else w if align == "end" else 0)
            g = text(e["text"], fs, x, num(e, "y") + fs * 0.95, align, color(e.get("strokeColor"), "#1e1e1e"))
            out.append(g)

    if not xs:
        return '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="64" viewBox="0 0 240 64"><rect width="100%" height="100%" fill="#ffffff"/><text x="120" y="38" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#868e96">(empty drawing)</text></svg>\n'
    x0, y0 = min(xs) - PAD, min(ys) - PAD
    w, h = max(xs) + PAD - x0, max(ys) + PAD - y0
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.0f}" height="{h:.0f}" viewBox="{x0:.1f} {y0:.1f} {w:.1f} {h:.1f}">'
        f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{w:.1f}" height="{h:.1f}" fill="#ffffff"/>' + "".join(out) + "</svg>\n"
    )


def main():
    if len(sys.argv) != 3:
        sys.exit("usage: fm-spec-render.py <scene.excalidraw> <out.svg>")
    try:
        scene = json.load(open(sys.argv[1]))
        assert scene["type"] == "excalidraw" and isinstance(scene["elements"], list)
    except Exception:
        sys.exit(f"fm-spec-render: {sys.argv[1]} is not an Excalidraw scene")
    with open(sys.argv[2], "w") as f:
        f.write(render(scene))


if __name__ == "__main__":
    main()
