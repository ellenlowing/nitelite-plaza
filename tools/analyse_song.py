#!/usr/bin/env python3
"""Estimate a song's beat phase and where the dance's "1" falls, for settings.json -> songs.<id>.
Usage:  python3 tools/analyse_song.py assets/song.m4a <bpm>
Needs: ffmpeg, and  pip install numpy librosa soundfile  (a venv is fine).
BPM is an input (tempo detection is unreliable on syncopated tracks: tap it in the site, or type it).
Calibrated against PLANET BUMP, whose timing was tuned by ear (phase 0.03, beatShift 3, phrase 1).
The downbeat is a best guess (low confidence margins are common) - check by ear and nudge/flip in Sync tools."""
import json, subprocess, sys, tempfile, os
import numpy as np, librosa

sr = 22050; hop = 128; fs = sr / hop

def analyse(path, bpm, bias=-0.025):
    wav = os.path.join(tempfile.mkdtemp(), 'a.wav')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-ac', '1', '-ar', str(sr), wav], check=True)
    y = librosa.load(wav, sr=sr, mono=True)[0]; dur = len(y) / sr; T = 60 / bpm
    S = np.abs(librosa.stft(y, n_fft=1024, hop_length=hop)); f = librosa.fft_frequencies(sr=sr, n_fft=1024)
    def flux(lo, hi):
        m = (f >= lo) & (f < hi); X = np.log1p(S[m].sum(axis=0) * 10); return np.maximum(0, np.diff(X, prepend=X[0]))
    full = flux(20, 11000); t = np.arange(len(full)) / fs
    best = (0, 0)
    for o in np.arange(0, T, 0.005):                      # beat phase: where onsets pile up on a grid of this tempo
        s = np.interp(np.arange(o, dur - 1, T), t, full).mean()
        if s > best[0]: best = (s, o)
    ph = (best[1] + bias) % T                             # bias: onset-detector latency, measured on Planet Bump
    beats = np.arange(ph, dur - 1, T)
    def at(vec, b, w=0.06):
        i0 = max(int((b - w) * fs), 0); i1 = int((b + w) * fs) + 1; return vec[i0:i1].max()
    low = np.log1p(S[(f >= 20) & (f < 200)].sum(axis=0))
    chroma = librosa.feature.chroma_stft(y=y, sr=sr, hop_length=hop, n_fft=2048)
    nov = np.r_[0, np.linalg.norm(np.diff(chroma, axis=1), axis=0)]; nov = np.convolve(nov, np.ones(9) / 9, 'same')
    rms = librosa.feature.rms(y=y, frame_length=1024, hop_length=hop)[0]
    tot = np.zeros(8)
    for vec in (rms, low, nov):                           # which of the 8 beats carries the phrase accent
        vals = np.array([at(vec, b) for b in beats]); fo = np.zeros(8)
        for i, v in enumerate(vals): fo[i % 8] += v
        tot += fo / fo.mean()
    acc = int(np.argmax(tot)); idx1 = (acc + 3) % 8       # on Planet Bump the dance's "1" is 3 beats after the accent
    srt = np.sort(tot)[::-1]
    return {'bpm': bpm, 'offset': round(float(ph), 4), 'beatShift': idx1 % 4, 'phrase': idx1 // 4,
            'confidence_margin': round(float(srt[0] / srt[1]), 3)}

if __name__ == '__main__':
    print(json.dumps(analyse(sys.argv[1], float(sys.argv[2])), indent=2))
