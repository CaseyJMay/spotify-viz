#!/bin/bash
export XDG_RUNTIME_DIR=/tmp/xdg; mkdir -p $XDG_RUNTIME_DIR; chmod 700 $XDG_RUNTIME_DIR
eval "$(dbus-launch --sh-syntax)"
pulseaudio -D --exit-idle-time=-1 -n --load="module-null-sink sink_name=speakers" --load="module-native-protocol-unix" 2>/dev/null
sleep 1; pactl set-default-sink speakers
time python3 /test/make_beat.py /tmp/beat.wav
ls -la /tmp/beat.wav
python3 -c "import wave,array; w=wave.open('/tmp/beat.wav'); a=array.array('h', w.readframes(48000)); print('file peak', max(abs(x) for x in a))"
paplay /tmp/beat.wav & sleep 2
pactl list sink-inputs | grep -E "Volume|Mute|Corked|State" | head
pactl list sinks | grep -E "State|Mute|Volume" | head -4
timeout 3 parec --latency-msec=50 -d speakers.monitor --raw --rate=8000 --channels=1 --format=s16le 2>/dev/null | python3 -c "import sys,array; a=array.array('h', sys.stdin.buffer.read()); print('monitor peak', max((abs(x) for x in a), default=0), 'n', len(a))"
