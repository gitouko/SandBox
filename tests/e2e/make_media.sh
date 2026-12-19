#!/bin/sh
# Generates the synthetic test media used by the end-to-end checks (requires ffmpeg).
set -e
cd "$(dirname "$0")" && mkdir -p media && cd media
ffmpeg -v error -y -f lavfi -i testsrc2=size=1280x720:rate=30 -f lavfi -i "sine=frequency=440:sample_rate=48000" -f lavfi -i "sine=frequency=550:sample_rate=48000" -filter_complex "[1][2]amerge=inputs=2[a]" -map 0:v -map "[a]" -t 8 -c:v libx264 -profile:v high -pix_fmt yuv420p -g 60 -c:a aac -b:a 160k -ac 2 clipA.mp4
ffmpeg -v error -y -f lavfi -i "mandelbrot=size=640x480:rate=25" -f lavfi -i "sine=frequency=660:sample_rate=48000" -t 6 -c:v libvpx-vp9 -b:v 800k -deadline realtime -cpu-used 8 -c:a libopus -ac 2 clipB.webm
# Frame index written as 8 black/white blocks (LSB at the left), robust to compression.
ffmpeg -v error -y -f lavfi -i "color=black:s=320x240:r=30,format=gray,geq=lum='255*mod(floor(N/pow(2\,floor(X/40)))\,2)'" -t 4 -c:v libx264 -pix_fmt yuv420p -g 30 -crf 10 index.mp4
ffmpeg -v error -y -f lavfi -i "sine=frequency=330:sample_rate=44100" -t 5 -c:a libmp3lame -b:a 192k tone.mp3
ffmpeg -v error -y -f lavfi -i "sine=frequency=220:sample_rate=48000" -t 3 -ac 2 tone.wav
ffmpeg -v error -y -f lavfi -i "testsrc=size=800x600" -frames:v 1 -vf "format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(hypot(X-400,Y-300),250),255,0)'" still.png
# A white flash on frame 30 and a 1 kHz click at 1.000 s, for A/V sync.
ffmpeg -v error -y -f lavfi -i "color=black:s=640x360:r=30" -f lavfi -i "aevalsrc='if(between(t,1.0,1.03),0.8*sin(2*PI*1000*t),0)':s=48000" -filter_complex "[0]drawbox=enable='eq(n,30)':x=0:y=0:w=640:h=360:color=white:t=fill[v]" -map "[v]" -map 1:a -t 3 -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 192k -ac 2 sync.mp4
# Display-rotation metadata (ffmpeg's display_rotation is counter-clockwise).
ffmpeg -v error -y -f lavfi -i "testsrc=size=640x360:rate=30" -t 3 -c:v libx264 -pix_fmt yuv420p plain.mp4
ffmpeg -v error -y -display_rotation 90 -i plain.mp4 -c copy rotated.mp4
ffmpeg -v error -y -display_rotation -90 -i plain.mp4 -c copy rot_m90.mp4
ffmpeg -v error -y -display_rotation 180 -i plain.mp4 -c copy rot_180.mp4
rm plain.mp4
# Export failure handling: an index-first file (the export check makes its second half unreadable),
# and sources whose audio and video streams end at different times.
ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -t 4 -c:v libx264 -pix_fmt yuv420p -g 30 -movflags +faststart faststart.mp4
ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 2 -filter_complex "[1]atrim=0:1[a]" -map 0:v -map "[a]" -c:v libx264 -pix_fmt yuv420p -c:a aac -ac 2 shortaudio.mp4
ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -f lavfi -i "sine=frequency=440:sample_rate=48000" -filter_complex "[0]trim=0:1[v]" -map "[v]" -map 1:a -t 2 -c:v libx264 -pix_fmt yuv420p -c:a aac -ac 2 shortvideo.mp4
# Variable frame rate: 3 of every 10 frames dropped, timestamps kept (gaps of up to 4 frame durations).
ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -t 2 -vf "select='lt(mod(n\,10)\,7)'" -fps_mode vfr -c:v libx264 -pix_fmt yuv420p vfr.mp4
# A one-second clip for Replace Media with looping (shorter than the source times the owner's project reads).
ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30" -f lavfi -i "sine=frequency=330:sample_rate=44100" -t 1 -c:v libx264 -pix_fmt yuv420p -g 15 -c:a aac -ac 2 onesec.mp4
# Three minutes of a slowly rising tone with a beat, for long pitched events (measure_pitch_seek.py).
ffmpeg -v error -y -f lavfi -i "aevalsrc='0.4*sin(2*PI*(220*t+0.5*t*t/60))*(0.6+0.4*sin(2*PI*2*t))|0.4*sin(2*PI*(330*t+0.5*t*t/60))*(0.6+0.4*sin(2*PI*2*t))':s=48000" -t 180 -c:a aac -b:a 160k long180.m4a
# 0.2.4: an impulse (5 ms at 0.8, then silence) for stateful audio effects, and a left-only tone for monitoring.
ffmpeg -v error -y -f lavfi -i "aevalsrc='if(lt(t,0.005),0.8,0)|if(lt(t,0.005),0.8,0)':s=48000" -t 2 -c:a pcm_s16le impulse.wav
ffmpeg -v error -y -f lavfi -i "aevalsrc='0.5*sin(2*PI*440*t)|0':s=48000" -t 3 -c:a pcm_s16le left.wav
# 0.2.6: bursts of a chord and noise at two levels, for dynamics, filters, modulation and restoration.
ffmpeg -v error -y -f lavfi -i "aevalsrc='(0.03+0.5*lt(mod(t,0.5),0.25)*(0.4+0.6*lt(mod(t,1),0.5)))*(0.5*sin(2*PI*110*t)+0.35*sin(2*PI*660*t)+0.2*sin(2*PI*5200*t)+0.1*(random(0)*2-1))|(0.03+0.5*lt(mod(t,0.5),0.25)*(0.4+0.6*lt(mod(t,1),0.5)))*(0.5*sin(2*PI*110*t)+0.35*sin(2*PI*880*t)+0.2*sin(2*PI*5200*t)+0.1*(random(1)*2-1))':s=48000" -t 3 -c:a pcm_s16le bursts.wav
# 0.2.8 timing oracle: 150 frames at 30000/1001 carrying their own index (10 blocks, LSB at the left) and a
# chirp in each channel (never the same twice), as PCM and as AAC laid out three ways: with an edit list
# stating the encoder's 1024 samples, as SandBox 0.2.8 renders it (2112 samples first, stated), and as
# VEGAS renders it (2112 samples first, an edit list starting at 0).
ffmpeg -v error -y -f lavfi -i "aevalsrc='0.5*sin(2*PI*(150*t+300*t*t))|0.5*sin(2*PI*(1200*t-100*t*t))':s=48000:d=5.005" -c:a pcm_s16le oracle.wav
ffmpeg -v error -y -f lavfi -i "color=black:s=320x180:r=30000/1001,format=gray,geq=lum='255*mod(floor(N/pow(2\,floor(X/32)))\,2)'" -frames:v 150 -c:v libx264 -pix_fmt yuv420p -g 30 -crf 8 oracle-video.mp4
ffmpeg -v error -y -i oracle-video.mp4 -i oracle.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k oracle-stated.mp4
ffmpeg -v error -y -i oracle-video.mp4 -i oracle.wav -map 0:v -map 1:a -c:v copy -af "adelay=delays=1088S:all=1" -c:a aac -b:a 256k oracle-028.mp4
python3 ../elst.py oracle-028.mp4 2112 5.005
cp oracle-028.mp4 oracle-vegas.mp4 && python3 ../elst.py oracle-vegas.mp4 0 stream
rm oracle-video.mp4
# 0.3.2 HEVC matrix (check_v032.py H): an H.264 control and HEVC Main (hvc1 and hev1 sample entries),
# Main 10 and Main in Matroska. Skipped where this ffmpeg has no libx265.
if ffmpeg -hide_banner -encoders 2>/dev/null | grep -q libx265; then
  mkdir -p hevc
  src=(-f lavfi -i testsrc2=s=640x360:r=30:d=3 -f lavfi -i sine=f=440:d=3:r=48000)
  ffmpeg -v error -y "${src[@]}" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest hevc/control-h264.mp4
  ffmpeg -v error -y "${src[@]}" -c:v libx265 -pix_fmt yuv420p -tag:v hvc1 -x265-params log-level=error -c:a aac -shortest hevc/hevc-main-hvc1.mp4
  ffmpeg -v error -y "${src[@]}" -c:v libx265 -pix_fmt yuv420p -tag:v hev1 -x265-params log-level=error -c:a aac -shortest hevc/hevc-main-hev1.mp4
  ffmpeg -v error -y "${src[@]}" -c:v libx265 -pix_fmt yuv420p10le -tag:v hvc1 -x265-params log-level=error -c:a aac -shortest hevc/hevc-main10-hvc1.mp4
  ffmpeg -v error -y "${src[@]}" -c:v libx265 -pix_fmt yuv420p -x265-params log-level=error -c:a libopus -shortest hevc/hevc-main.mkv
fi
echo "Test media written to $(pwd)"
