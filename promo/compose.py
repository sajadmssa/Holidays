"""Assemble the final promo: HTML scenes + real app footage + captions + narration + SFX + music.

Inputs (produced by earlier steps):
  build/timeline.json            scene order, start, duration
  build/clips/<html-id>.mp4      HTML-rendered scenes (render_html_clips.js)
  build/footage/raw.mp4          screen recording of the real app (drive.js)
  build/footage/drive-log.json   event marks + recording offset
  build/audio/<id>.mp3           narration per scene (make_audio.py)
Output:
  leave-system-promo.mp4 (1920x1080, H.264 + AAC, -14 LUFS)
"""
import json
import os
import shutil
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
B = os.path.join(HERE, "build")
CLIPS = os.path.join(B, "clips")
FOOT = os.path.join(B, "footage")
WORK = os.path.join(B, "compose")
OUT = os.path.join(HERE, "leave-system-promo.mp4")
FPS = 30
HTML_SCENES = {"intro", "problem", "sick", "outro"}
CAPTIONS = {
    "employees": ("إدارة الموظفين", "كل بيانات الموظف في مكان واحد"),
    "register": ("تسجيل الإجازة", "احتساب تلقائي وحماية للرصيد"),
    "dashboard": ("لوحة المؤشرات", "من بالإجازة، ومن يباشر قريباً"),
    "reports": ("التقارير", "أرصدة وتراكم سنوي جاهز للمراجعة"),
    "security": ("سجل التدقيق", "كل حركة مسجلة وقابلة للمراجعة"),
}


def run(cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def probe(path):
    return float(subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", path],
        capture_output=True, text=True, check=True).stdout.strip())


def caption_png(scene_id, kicker, title, out_png):
    """Transparent 1920x1080 caption card, rendered from HTML so Arabic shaping is correct."""
    from playwright.sync_api import sync_playwright
    html = f"""<html dir='rtl'><head><meta charset='utf-8'><style>
    @font-face {{ font-family:'Cairo'; src:url('file://{os.path.join(HERE,'fonts','Cairo-Bold.ttf')}'); font-weight:700; }}
    html,body{{margin:0;width:1920px;height:1080px;background:transparent;font-family:'Cairo';color:#fff;overflow:hidden}}
    .card{{position:absolute;top:70px;right:110px;padding:26px 44px 28px;border-radius:22px;
      background:linear-gradient(135deg,rgba(15,23,42,.92),rgba(30,58,138,.86));
      border-right:8px solid #2563eb;box-shadow:0 20px 50px rgba(0,0,0,.4);text-align:right}}
    .k{{font-size:28px;color:#93c5fd;font-weight:700;margin-bottom:6px}}
    .t{{font-size:58px;font-weight:700;line-height:1.2}}
    </style></head><body><div class='card'><div class='k'>{kicker}</div><div class='t'>{title}</div></div></body></html>"""
    tmp = os.path.join(WORK, f"cap-{scene_id}.html")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(html)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--no-sandbox"])
        pg = b.new_page(viewport={"width": 1920, "height": 1080})
        pg.goto("file://" + tmp)
        pg.evaluate("document.fonts.ready")
        pg.screenshot(path=out_png, omit_background=True)
        b.close()


def cut_footage(scene, drive, out):
    """Trim the recording to this scene's window, with fades for clean cuts."""
    start = scene["start"] - drive["base"] + drive["ffOffset"]
    dur = scene["duration"]
    run(["ffmpeg", "-y", "-ss", f"{start:.3f}", "-i", os.path.join(FOOT, "raw.mp4"), "-t", f"{dur:.3f}",
         "-vf", f"fade=t=in:st=0:d=0.4,fade=t=out:st={dur-0.4:.3f}:d=0.4,fps={FPS}",
         "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-preset", "medium", out])


def make_clip(scene, drive):
    sid = scene["id"]
    dur = scene["duration"]
    out = os.path.join(WORK, f"{sid}.mp4")
    if sid in HTML_SCENES:
        shutil.copy(os.path.join(CLIPS, f"{sid}.mp4"), out)
        return out
    raw = os.path.join(WORK, f"{sid}-raw.mp4")
    cut_footage(scene, drive, raw)
    kicker, title = CAPTIONS[sid]
    png = os.path.join(WORK, f"cap-{sid}.png")
    caption_png(sid, kicker, title, png)
    # caption shows for the first ~6s, then fades out
    run(["ffmpeg", "-y", "-loop", "1", "-t", f"{dur:.3f}", "-i", png, "-i", raw,
         "-filter_complex",
         "[0:v]format=rgba,fade=t=in:st=0:d=0.5:alpha=1,fade=t=out:st=5.5:d=0.8:alpha=1[cap];"
         "[1:v][cap]overlay=0:0:format=auto,format=yuv420p[v]",
         "-map", "[v]", "-r", str(FPS), "-c:v", "libx264", "-crf", "17", "-preset", "medium", out])
    return out


def make_sfx():
    """Basic synthesized UI sounds (placeholders for real sample libraries)."""
    sfx = {}
    specs = {
        "chime": "aevalsrc='(0.45*sin(2*PI*880*t)+0.3*sin(2*PI*1318*t))*exp(-3.5*t)':d=0.9:s=44100",
        "click": "anoisesrc=d=0.035:c=white:a=0.5,highpass=f=1800,afade=t=out:st=0:d=0.035",
        "whoosh": "anoisesrc=d=0.9:c=pink:a=0.35,bandpass=f=900:w=1400,afade=t=in:st=0:d=0.45,afade=t=out:st=0.45:d=0.45",
        "alert": "aevalsrc='0.35*sin(2*PI*660*t)*exp(-2.5*t)+0.2*sin(2*PI*495*t)*exp(-2.5*t)':d=0.9:s=44100",
    }
    for name, expr in specs.items():
        out = os.path.join(WORK, f"sfx-{name}.wav")
        if name in ("chime", "alert"):
            run(["ffmpeg", "-y", "-f", "lavfi", "-i", expr, out])
        else:
            run(["ffmpeg", "-y", "-f", "lavfi", "-i", expr, "-ar", "44100", out])
        sfx[name] = out
    return sfx


def make_music(total):
    out = os.path.join(WORK, "music.wav")
    expr = (f"0.05*sin(2*PI*130.8*t)+0.04*sin(2*PI*196*t)+0.03*sin(2*PI*261.6*t)*(0.6+0.4*sin(2*PI*0.2*t))")
    run(["ffmpeg", "-y", "-f", "lavfi", "-i", f"aevalsrc={expr}:d={total:.3f}:s=44100",
         "-af", f"lowpass=f=900,afade=t=in:st=0:d=3,afade=t=out:st={total-4:.3f}:d=4,volume=0.55", out])
    return out


def main():
    os.makedirs(WORK, exist_ok=True)
    tl = json.load(open(os.path.join(B, "timeline.json"), encoding="utf-8"))
    drive = json.load(open(os.path.join(FOOT, "drive-log.json"), encoding="utf-8"))
    total = tl["total"]

    # 1) video clips per scene
    clips = [make_clip(s, drive) for s in tl["scenes"]]
    listfile = os.path.join(WORK, "concat.txt")
    with open(listfile, "w", encoding="utf-8") as f:
        for c in clips:
            f.write(f"file '{c}'\n")
    video = os.path.join(WORK, "video.mp4")
    run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", listfile, "-c", "copy", video])

    # 2) audio: narration + SFX (at scene cuts and driver events) + music bed
    sfx = make_sfx()
    inputs, parts = [], []
    def add_input(path):
        inputs.append(path)
        return len(inputs) - 1

    for s in tl["scenes"]:
        i = add_input(os.path.join(B, s["audio"]))
        ms = int(round((s["start"] + 0.25) * 1000))
        parts.append(f"[{i}:a]adelay={ms}|{ms},volume=1.0[n{i}]")
        # whoosh at every scene cut (except the first)
        if s["start"] > 0:
            j = add_input(sfx["whoosh"])
            wms = max(0, int(round((s["start"] - 0.2) * 1000)))
            parts.append(f"[{j}:a]adelay={wms}|{wms},volume=0.5[w{j}]")

    # events from the driver: chime on saves/adds, alert on overlap warning
    base_start = next(s["start"] for s in tl["scenes"] if s["id"] == "employees")
    for ev in drive["events"]:
        name = ev["name"]
        if any(k in name for k in ("added", "saved", "confirmed")):
            kind = "chime"
        elif "overlap warning" in name:
            kind = "alert"
        elif name.endswith(":start") or "filter urgent" in name:
            kind = "click"
        else:
            continue
        t_tl = base_start + ev["t"]
        j = add_input(sfx[kind])
        ms = max(0, int(round(t_tl * 1000)))
        parts.append(f"[{j}:a]adelay={ms}|{ms},volume=0.55[e{j}]")

    m = add_input(make_music(total))
    parts.append(f"[{m}:a]volume=0.6[mu]")

    import re
    out_labels = re.findall(r"\[(n\d+|w\d+|e\d+|mu)\]", " ".join(parts))
    graph = ";".join(parts) + ";" + "".join(f"[{l}]" for l in out_labels) + \
        f"amix=inputs={len(out_labels)}:normalize=0:duration=longest,loudnorm=I=-14:TP=-1.5:LRA=11[a]"

    audio = os.path.join(WORK, "audio-mix.wav")
    cmd = ["ffmpeg", "-y"]
    for p in inputs:
        cmd += ["-i", p]
    cmd += ["-filter_complex", graph, "-map", "[a]", "-ar", "48000", "-ac", "2", audio]
    run(cmd)

    # 3) final mux
    run(["ffmpeg", "-y", "-i", video, "-i", audio, "-map", "0:v", "-map", "1:a",
         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", OUT])
    print("OUT", OUT, f"{probe(OUT):.1f}s")


if __name__ == "__main__":
    main()
