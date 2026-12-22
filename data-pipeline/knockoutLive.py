#!/usr/bin/env python3
"""
Knockout Live assembly, the production port of the APPROVED v9 sample.

Sample history (~/workspace/smash-idea-samples/scratch/): build-v6.py
(the playful push take), build-frames-v8.py (the still composed at the
measured settle offset), build-result-v8.py (the result block shifted
by the same offset), build-v8.py (the join) and build-v9.py (the
gradual fade). Woon approved v9 on Dec 21, 2026 ("Love it"). This
script spends NO video generation: it takes an existing AI motion
take and assembles it to that standard.

Generation wording note (for whoever produces the take): the action
in the take is the v6 PLAYFUL PUSH - the winner turns with a smile
and gives the loser one light open-handed push; the loser stumbles
or slides out playfully; no lunge, strike, or hard fall. A firm or
serious push wording was blocked twice by the video tool's integrity
check on Dec 21, 2026, while the playful push wording passed. Keep
the playful pattern. Production cap: one generation per day.

The v9 standard implemented here:
- the take opens at full brightness, no fade in, trimmed to its
  first TAKE_TRIM_SEC seconds at 30 fps;
- the ending still is the winner's cropped (waist-up) repo cutout
  composed at the SAME eye level and position where the motion
  leaves her: the settle offset is measured by template matching
  the still's head band against the take's last frames, the still
  is rebuilt at that offset, and the whole result block (name,
  KNOCKS OUT line, score, chip) is shifted by the same offset to
  meet her. The player is never glided or moved;
- the motion-to-still transition is a gradual eased crossfade of
  30 frames (1.0 s at 30 fps), smoothstep, starting once she has
  settled front-facing (detected from the head-band match score,
  fallback: 11 frames before the take ends, as measured in v9);
  intermediate frames blend toward a variant of the still whose
  cutout bottom edge is feathered into the ink, so the waist crop
  never flashes as a seam;
- the final motion frame is the still itself, pixel for pixel, and
  the result segment opens on that same still with the text
  animating in around it.

Usage:
  python3 data-pipeline/knockoutLive.py --take TAKE.mp4 \
    --winner-cutout PATH.png --winner-name "Marta Kostyuk" \
    --loser-name "Jessica Pegula" --score "4-6 6-3 6-4" \
    --model-pct 63 --event-label "Australian Open" \
    --day-label "Day 1" --fonts-dir data-pipeline/fonts \
    --work-dir DIR --out OUT.mp4
Prints one JSON line with the probe and the verification numbers.
"""
import argparse, json, os, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1080, 1920, 30
FADE_LEN = 30                 # 1.0 s at 30 fps, the v9 gradual fade
TAKE_TRIM_SEC = 4.6           # the v6/v9 settle window standard
RESULT_FRAMES = 72            # 2.4 s at 30 fps, as build-result-v8.py
INK = (7, 10, 18)
VOLT = (200, 245, 66)
WHITE = (255, 255, 255)


def smoothstep(t):
    return t * t * (3 - 2 * t)


def run(cmd):
    subprocess.run(cmd, check=True, capture_output=True)


def alpha_bbox(im):
    al = np.asarray(im.convert('RGBA'))[:, :, 3]
    ys, xs = np.where(al > 24)
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def build_still(cutout_path, shift=(0, 0)):
    """The v8 still: cropped repo cutout, width 640, centred at
    (540, 840) plus the measured settle shift, on the ink frame."""
    img = Image.new('RGBA', (W, H), INK + (255,))
    d = ImageDraw.Draw(img)
    d.rectangle([36, 36, W - 36, H - 36], outline=VOLT + (60,), width=2)
    sprite = Image.open(cutout_path).convert('RGBA')
    scale = 640 / sprite.width
    sp = sprite.resize((640, max(2, int(sprite.height * scale))), Image.LANCZOS)
    dx = int(540 - sp.width / 2) + shift[0]
    dy = int(840 - sp.height / 2) + shift[1]
    img.alpha_composite(sp, (dx, dy))
    x0, y0, x1, y1 = alpha_bbox(sp)
    bbox = (dx + x0, dy + y0, dx + x1, dy + y1)
    return img.convert('RGB'), sp, (dx, dy), bbox


def head_template(still_rgb, sp, place):
    """Head band of the composed still (top 45 percent of the figure),
    as a grayscale patch plus its frame position."""
    x0, y0, x1, y1 = alpha_bbox(sp)
    fx0, fy0 = place[0] + x0, place[1] + y0
    fh = y1 - y0 + 1
    band_h = int(fh * 0.45)
    arr = np.asarray(still_rgb.convert('L'), dtype=np.float32)
    return arr[fy0:fy0 + band_h, fx0:fx0 + (x1 - x0 + 1)], (fx0, fy0)


def match_offset(take_last, patch, base_xy):
    """Search the take's last frame for the patch near its composed
    position; returns the (dx, dy) that best aligns the still."""
    frame = np.asarray(take_last.convert('L'), dtype=np.float32)
    ph, pw = patch.shape
    bx, by = base_xy
    best = (1e18, 0, 0)
    for step, span_x, span_y in [(4, range(-64, 85, 4), range(-280, 45, 4)),
                                 (1, None, None)]:
        if step == 1:
            span_x = range(best[1] - 4, best[1] + 5)
            span_y = range(best[2] - 4, best[2] + 5)
        for dy in span_y:
            for dx in span_x:
                x, y = bx + dx, by + dy
                if x < 0 or y < 0 or x + pw > W or y + ph > H:
                    continue
                diff = np.abs(frame[y:y + ph, x:x + pw] - patch).mean()
                if diff < best[0]:
                    best = (float(diff), dx, dy)
    return best  # (score, dx, dy)


def main():
    ap = argparse.ArgumentParser()
    for a in ['take', 'winner-cutout', 'winner-name', 'loser-name', 'score',
              'event-label', 'day-label', 'fonts-dir', 'work-dir', 'out']:
        ap.add_argument(f'--{a}', required=True)
    ap.add_argument('--model-pct', required=True, type=int)
    args = ap.parse_args()

    if not os.path.exists(args.take):
        print(json.dumps({'hold': 'no-motion-take', 'take': args.take}))
        sys.exit(2)
    os.makedirs(args.work_dir, exist_ok=True)
    frames_dir = os.path.join(args.work_dir, 'take')
    os.makedirs(frames_dir, exist_ok=True)
    run(['ffmpeg', '-y', '-v', 'error', '-i', args.take,
         '-vf', f'fps={FPS},scale={W}:{H}', '-t', str(TAKE_TRIM_SEC),
         os.path.join(frames_dir, '%04d.png')])
    names = sorted(f for f in os.listdir(frames_dir) if f.endswith('.png'))
    if not names:
        print(json.dumps({'hold': 'take-has-no-frames', 'take': args.take}))
        sys.exit(2)
    take = [Image.open(os.path.join(frames_dir, n)).convert('RGB') for n in names]
    n_take = len(take)

    # Measure the settle offset against the still at its base place.
    still0, sp, place0, _ = build_still(args.winner_cutout, (0, 0))
    patch, base_xy = head_template(still0, sp, place0)
    score, dx, dy = match_offset(take[-1], patch, base_xy)
    still, sp, place, bbox = build_still(args.winner_cutout, (dx, dy))

    # Feathered blend target: the cutout bottom edge fades into the
    # ink over its last 60 rows (the v8/v9 soft still).
    still_arr = np.asarray(still).astype(np.float32)
    soft = still_arr.copy()
    band_bot = bbox[3]
    band_top = band_bot - 60
    for yy in range(band_top, band_bot + 1):
        f = (yy - band_top) / 60.0
        soft[yy] = still_arr[yy] * (1 - f) + np.array(INK, dtype=np.float32) * f

    # Fade start: the first frame from 55 percent on whose head band
    # matches the settled last frame closely (she has stopped
    # turning). Fallback mirrors v9: 11 frames before the take ends.
    last_gray = np.asarray(take[-1].convert('L'), dtype=np.float32)
    hx, hy = base_xy[0] + dx, base_xy[1] + dy
    ph, pw = patch.shape
    settled = last_gray[hy:hy + ph, hx:hx + pw]
    fade_start = max(0, n_take - 12)
    for i in range(int(n_take * 0.55), n_take):
        g = np.asarray(take[i].convert('L'), dtype=np.float32)
        if np.abs(g[hy:hy + ph, hx:hx + pw] - settled).mean() < 6.0:
            fade_start = i
            break

    out_dir = os.path.join(args.work_dir, 'final')
    os.makedirs(out_dir, exist_ok=True)
    out_frames = []
    for i in range(fade_start):
        out_frames.append(np.asarray(take[i]).astype(np.float32))
    last_take = np.asarray(take[-1]).astype(np.float32)
    for k in range(1, FADE_LEN + 1):
        src_idx = fade_start + k - 1
        src = np.asarray(take[src_idx]).astype(np.float32) if src_idx < n_take else last_take
        if k == FADE_LEN:
            out_frames.append(still_arr)
        else:
            a = smoothstep(k / FADE_LEN)
            out_frames.append(src * (1 - a) + soft * a)
    for i, arr in enumerate(out_frames):
        Image.fromarray(arr.astype(np.uint8)).save(os.path.join(out_dir, f'{i + 1:04d}.png'))
    last_motion = len(out_frames)
    exact = np.array_equal(
        np.asarray(Image.open(os.path.join(out_dir, f'{last_motion:04d}.png')).convert('RGB')),
        np.asarray(still))

    # Result segment over the still (build-result-v8.py geometry, the
    # whole block shifted by the same measured offset).
    anton = lambda s: ImageFont.truetype(os.path.join(args.fonts_dir, 'Anton-Regular.ttf'), s)
    black = lambda s: ImageFont.truetype(os.path.join(args.fonts_dir, 'ArchivoBlack-Regular.ttf'), s)
    cx = W / 2 + dx
    winner_last = args.winner_name.split()[-1].upper()
    loser_last = args.loser_name.split()[-1].upper()

    def ease_out(p):
        return 1 - (1 - p) ** 3

    def clamp(p):
        return max(0.0, min(1.0, p))

    def fade_layer(base, layer, alpha):
        if alpha <= 0:
            return
        a = np.asarray(layer.split()[3]).astype(np.float32) * alpha
        layer.putalpha(Image.fromarray(a.astype(np.uint8), 'L'))
        base.alpha_composite(layer)

    still_rgba = still.convert('RGBA')
    for f in range(RESULT_FRAMES):
        img = still_rgba.copy()
        hp = clamp(f / 9.0)
        if hp > 0:
            layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            d = ImageDraw.Draw(layer)
            d.ellipse([64, 70, 96, 102], fill=VOLT + (255,))
            d.text((112, 62), 'SMASH', font=black(44), fill=WHITE + (255,), anchor='la')
            d.text((W - 64, 66), 'KNOCKOUT', font=black(30), fill=VOLT + (255,), anchor='ra')
            d.rectangle([0, H - 92, W, H], fill=WHITE + (255,))
            d.text((64, H - 66), f'{args.event_label} - {args.day_label}'.upper(), font=anton(38), fill=INK + (255,), anchor='la')
            d.text((W - 64, H - 66), 'SMASH', font=anton(38), fill=INK + (255,), anchor='ra')
            fade_layer(img, layer, hp)
        lines = [
            (winner_last, anton(120), VOLT, 1300 + dy, 3),
            (f'KNOCKS OUT {loser_last}', anton(72), WHITE, 1445 + dy, 8),
            (args.score.replace(' ', '  '), black(56), WHITE, 1560 + dy, 13),
        ]
        for s, fo, fill, yy, start in lines:
            lp = clamp((f - start) / 10.0)
            if lp <= 0:
                continue
            rise = 26 * (1 - ease_out(lp))
            layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            ld = ImageDraw.Draw(layer)
            ld.text((cx, yy + rise), s, font=fo, fill=fill + (255,), anchor='ma')
            fade_layer(img, layer, lp)
        cp = clamp((f - 21) / 10.0)
        if cp > 0:
            chip_y, chip_h = 1690 + dy, 72
            label = f'THE MODEL CALLED IT - {args.model_pct}%'
            probe = ImageDraw.Draw(img)
            tw = probe.textlength(label, font=black(38))
            layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            ld = ImageDraw.Draw(layer)
            ld.rectangle([cx - tw / 2 - 30, chip_y, cx + tw / 2 + 30, chip_y + chip_h],
                         outline=VOLT + (255,), width=3)
            ld.text((cx, chip_y + 14), label, font=black(38), fill=VOLT + (255,), anchor='ma')
            fade_layer(img, layer, cp)
        img.convert('RGB').save(os.path.join(out_dir, f'{last_motion + 1 + f:04d}.png'))

    total = last_motion + RESULT_FRAMES
    run(['ffmpeg', '-y', '-v', 'error', '-framerate', str(FPS), '-i',
         os.path.join(out_dir, '%04d.png'), '-c:v', 'libx264', '-pix_fmt',
         'yuv420p', '-crf', '18', '-movflags', '+faststart', args.out])
    probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                            '-show_entries', 'stream=width,height,codec_name,pix_fmt,duration',
                            '-of', 'json', args.out], capture_output=True, text=True)
    info = (json.loads(probe.stdout or '{}').get('streams') or [{}])[0]
    print(json.dumps({
        'out': args.out, 'frames': total, 'motionFrames': last_motion,
        'takeFrames': n_take, 'fadeStartFrame': fade_start + 1,
        'settleOffset': [dx, dy], 'settleMatchScore': round(score, 2),
        'figureBbox': bbox, 'lastMotionFrameIsStill': bool(exact),
        'probe': info,
    }))


if __name__ == '__main__':
    main()
