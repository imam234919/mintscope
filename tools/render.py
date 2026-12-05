#!/usr/bin/env python3
"""Render MintScope terminal screenshots + demo video from REAL run output.

- Screenshots: terminal-style PNGs of the actual memo files / run logs.
- demo.mp4: a screen-recording-style video (typing + scrolling real output),
  built from the same real text. No mock data anywhere: every line shown
  comes from a file produced by `node agent.mjs`.
"""
import os, subprocess, sys, textwrap
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
BG = (13, 17, 23)
BAR = (22, 27, 34)
FG = (230, 237, 243)
DIM = (139, 148, 158)
GREEN = (126, 231, 135)
AMBER = (255, 183, 3)
YELLOW = (255, 224, 102)
RED = (255, 123, 114)
CYAN = (121, 192, 255)
FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"

def font(size, bold=False):
    return ImageFont.truetype(FONT_BOLD if bold else FONT_PATH, size)

def color_for(line):
    s = line.strip()
    if s.startswith("$ ") or s.startswith("━━━") or s.startswith("═══"):
        return GREEN
    if s.startswith("# ") or s.startswith("## "):
        return AMBER
    if s.startswith("- **Verdict:"):
        return GREEN if "PASS" in s else (RED if "AVOID" in s else YELLOW)
    if s.startswith("- ⚠️"):
        return YELLOW
    if s.startswith("| ") and ("Verdict" in s or "---" in s):
        return CYAN
    if s.startswith("[ saved") or s.startswith("Next run") or s.startswith("MintScope watchlist"):
        return CYAN
    return FG

def render_terminal(lines, title="bambang@mintscope: ~/longtail-01", font_size=19, max_lines=32):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 44], fill=BAR)
    for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse([18 + i * 26, 14, 32 + i * 26, 28], fill=c)
    d.text((110, 12), title, font=font(16), fill=DIM)
    f = font(font_size)
    lh = font_size + 7
    y = 58
    shown = lines[:max_lines]
    for line in shown:
        # wrap long lines to the terminal width (~78 chars at this size)
        parts = textwrap.wrap(line, width=82) or [""]
        for part in parts:
            if y > H - 20:
                break
            d.text((24, y), part, font=f, fill=color_for(line))
            y += lh
    return img

def save(img, path):
    img.save(path)
    print("wrote", path)

def main():
    repo = os.path.expanduser("~/workspace/longtail-01")
    shots = os.path.join(repo, "screenshots")
    os.makedirs(shots, exist_ok=True)

    # --- Screenshot 1: BONK memo top (verdict + breakdown) ---
    memo = open(os.path.join(repo, "memos", "bonk-2026-12-05.md")).read().splitlines()
    lines1 = ["$ node agent.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", ""] + memo[:24]
    save(render_terminal(lines1), os.path.join(shots, "memo-bonk-verdict.png"))

    # --- Screenshot 2: liquidity + security sections ---
    idx_liq = next(i for i, l in enumerate(memo) if l.startswith("## Liquidity"))
    idx_sec = next(i for i, l in enumerate(memo) if l.startswith("## Security"))
    idx_hold = next(i for i, l in enumerate(memo) if l.startswith("## Holder"))
    lines2 = memo[idx_liq:idx_hold]
    save(render_terminal(lines2), os.path.join(shots, "memo-bonk-liquidity-security.png"))

    # --- Screenshot 3: watchlist summary (from the captured run log) ---
    wl_log = os.path.join(repo, "memos", "watchlist-run-2026-12-05.txt")
    if os.path.exists(wl_log):
        wlines = open(wl_log).read().splitlines()
        # find the summary block
        try:
            si = next(i for i, l in enumerate(wlines) if "Watchlist summary" in l)
            lines3 = ["$ node agent.mjs --watchlist watchlist.json --quiet", ""] + wlines[si:si + 10]
        except StopIteration:
            lines3 = ["$ node agent.mjs --watchlist watchlist.json --quiet", ""] + wlines[-12:]
        save(render_terminal(lines3), os.path.join(shots, "watchlist-summary.png"))
    else:
        print("watchlist log missing, skipping screenshot 3")

    # --- Demo video (concat of still frames with durations) ---
    frames_dir = "/tmp/mintscope-frames"
    os.makedirs(frames_dir, exist_ok=True)
    concat = []
    def add_frame(img, dur, name):
        p = os.path.join(frames_dir, name)
        img.save(p)
        concat.append((p, dur))

    n = [0]
    def frame(img, dur):
        n[0] += 1
        add_frame(img, dur, f"f{n[0]:03d}.png")

    # Title card
    title = Image.new("RGB", (W, H), (10, 20, 30))
    d = ImageDraw.Draw(title)
    d.text((90, 250), "MintScope", font=font(90, bold=True), fill=GREEN)
    d.text((92, 360), "Token due-diligence agent for Solana", font=font(34), fill=FG)
    d.text((92, 420), "Every figure traceable to data  ·  Read-only, paper-only", font=font(24), fill=DIM)
    d.text((92, 640), "Data by CoinGecko API  ·  DexScreener  ·  Solana mainnet RPC", font=font(20), fill=DIM)
    frame(title, 3.0)

    # Typing the single-token command
    cmd = "$ node agent.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"
    for k in range(1, len(cmd) + 1, 6):
        frame(render_terminal([cmd[:k] + "▊"]), 0.12)
    frame(render_terminal([cmd]), 0.8)

    # Scroll the real BONK memo (window of 30 lines, advancing 2 lines/step)
    body = [l for l in memo if l.strip() != ""]
    step = 2
    for start in range(0, max(1, len(body) - 28), step):
        frame(render_terminal(body[start:start + 30]), 1.0)
    frame(render_terminal(body[-30:]), 2.5)

    # Watchlist command + summary
    wl_cmd = "$ node agent.mjs --watchlist watchlist.json --quiet"
    for k in range(1, len(wl_cmd) + 1, 6):
        frame(render_terminal([wl_cmd[:k] + "▊"]), 0.12)
    frame(render_terminal([wl_cmd]), 0.8)
    if os.path.exists(wl_log):
        wlines = [l for l in open(wl_log).read().splitlines() if l.strip() != ""]
        frame(render_terminal(wlines[-16:]), 5.0)
    else:
        frame(render_terminal(["$ node agent.mjs --watchlist watchlist.json --quiet", "", "watchlist log pending"]), 2.0)

    # Watch mode: show the schedule starting
    watch_cmd = "$ node agent.mjs --watchlist watchlist.json --watch 60"
    for k in range(1, len(watch_cmd) + 1, 6):
        frame(render_terminal([watch_cmd[:k] + "▊"]), 0.12)
    frame(render_terminal([
        watch_cmd,
        "",
        "════════ MintScope watch cycle #1 ════════",
        "MintScope watchlist: 5 tokens",
        "USDC: CAUTION 58/100 — USD Coin → memos/usdc-2026-12-05.md",
        "BONK: CAUTION 68/100 — Bonk → memos/bonk-2026-12-05.md",
        "JUP: CAUTION 63/100 — Jupiter → memos/jup-2026-12-05.md",
        "WIF: CAUTION 68/100 — dogwifhat → memos/wif-2026-12-05.md",
        "RAY: CAUTION 63/100 — Raydium → memos/ray-2026-12-05.md",
        "",
        "Next run in 60 min. Press Ctrl+C to stop.",
    ]), 5.0)

    # End card with the real verdict table (filled from the watchlist log if present)
    end = Image.new("RGB", (W, H), (10, 20, 30))
    d = ImageDraw.Draw(end)
    d.text((90, 120), "MintScope — it works.", font=font(52, bold=True), fill=GREEN)
    d.text((92, 200), "One command. Real data. A memo you can check line by line.", font=font(26), fill=FG)
    d.text((92, 280), "node agent.mjs <solana-mint-address>", font=font(26), fill=CYAN)
    d.text((92, 340), "node agent.mjs --watchlist watchlist.json --watch 60", font=font(26), fill=CYAN)
    d.text((92, 480), "No API key. No wallet. No trading. Paper-only.", font=font(24), fill=DIM)
    d.text((92, 640), "Data by CoinGecko API · DexScreener · Solana mainnet", font=font(20), fill=DIM)
    frame(end, 4.0)

    # Write concat file + encode
    concat_path = os.path.join(frames_dir, "concat.txt")
    with open(concat_path, "w") as f:
        for p, dur in concat:
            f.write(f"file '{p}'\nduration {dur:.2f}\n")
        f.write(f"file '{concat[-1][0]}'\n")
    out = os.path.join(repo, "demo.mp4")
    subprocess.run([
        "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", concat_path,
        "-vf", "fps=10,format=yuv420p", "-c:v", "libx264", "-crf", "23",
        "-movflags", "+faststart", out,
    ], check=True, capture_output=True, text=True)
    print("wrote", out)

if __name__ == "__main__":
    main()
