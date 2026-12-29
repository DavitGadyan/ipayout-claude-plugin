import json, subprocess, sys
n = json.load(open('narration.json'))
segs = []  # (frame, audio, scene)
for si, s in enumerate(n):
    for ki, _ in enumerate(s['steps']):
        segs.append((f'frames/s{si}k{ki}.png', f'audio/s{si}k{ki}.aiff', si))
dur = lambda f: float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).decode())
LEAD, TRAIL = 0.2, 0.3
d, lead = [], []
for i, (_, a, _) in enumerate(segs):
    l = 0.7 if i == 0 else LEAD
    t = 1.8 if i == len(segs) - 1 else TRAIL
    lead.append(l); d.append(l + dur(a) + t)
# transition INTO segment i: longer between scenes
x = [0] + [0.6 if segs[i][2] != segs[i - 1][2] else 0.35 for i in range(1, len(segs))]
# audio: each chunk delayed by its lead (+ the fade into it), padded to its segment length
parts = []
for i, (_, a, _) in enumerate(segs):
    out = f'audio/p{i}.wav'
    delay = int((lead[i] + x[i] * 0.5) * 1000)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', a, '-af', f'aresample=48000,aformat=channel_layouts=mono,adelay={delay},apad', '-t', f'{d[i]:.3f}', '-ar', '48000', '-ac', '1', out], check=True)
    parts.append(out)
open('audio/list.txt', 'w').write(''.join(f"file '{p.split('/')[-1]}'\n" for p in parts))
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', 'audio/list.txt', '-c:a', 'pcm_s16le', 'audio/voice.wav'], check=True)
# video: still frames cross-faded; clip i lasts d[i] + the fade out of it
cmd = ['ffmpeg', '-y', '-v', 'error']
for i, (f, _, _) in enumerate(segs):
    ln = d[i] + (x[i + 1] if i + 1 < len(segs) else 0)
    cmd += ['-loop', '1', '-framerate', '30', '-t', f'{ln:.3f}', '-i', f]
cmd += ['-i', 'audio/voice.wav']
fc = [f'[{i}:v]scale=1920:1080,setsar=1,format=yuv420p[v{i}]' for i in range(len(segs))]
prev, T = 'v0', 0.0
for i in range(1, len(segs)):
    T += d[i - 1]
    fc.append(f'[{prev}][v{i}]xfade=transition=fade:duration={x[i]}:offset={T:.3f}[x{i}]')
    prev = f'x{i}'
fc.append(f'[{prev}]fade=t=in:st=0:d=0.4,fade=t=out:st={sum(d) - 0.6:.3f}:d=0.6[vout]')
fc.append(f'[{len(segs)}:a]afade=t=out:st={sum(d) - 0.5:.3f}:d=0.5,loudnorm=I=-16:TP=-1.5:LRA=11[aout]')
cmd += ['-filter_complex', ';'.join(fc), '-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30',
        '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', '-t', f'{sum(d):.3f}', sys.argv[1]]
subprocess.run(cmd, check=True)
print(f'segments {len(segs)}, length {sum(d):.1f}s')
