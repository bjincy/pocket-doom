// Sound effects and MUS music for the browser Doom engine.
(function (global) {
  const state = {
    ctx: null,
    sfxGain: null,
    musGain: null,
    sounds: new Map(),
    chans: [],
    songs: new Map(),
    nextSong: 1,
    current: null,
    musicVolume: 0.7,
    sfxVolume: 0.85,
    paused: false,
  };

  function ensure() {
    if (!state.ctx) {
      const Ctx = global.AudioContext || global.webkitAudioContext;
      state.ctx = new Ctx();
      state.sfxGain = state.ctx.createGain();
      state.musGain = state.ctx.createGain();
      state.sfxGain.gain.value = state.sfxVolume;
      state.musGain.gain.value = state.musicVolume;
      state.sfxGain.connect(state.ctx.destination);
      state.musGain.connect(state.ctx.destination);
    }
    if (state.ctx.state === "suspended") {
      state.ctx.resume().catch(function () {});
    }
    return state.ctx;
  }

  function heapBytes(module, ptr, len) {
    const heap = module.HEAPU8;
    return heap.subarray(ptr, ptr + len);
  }

  function decodeSfx(module, lump, ptr, len) {
    if (state.sounds.has(lump)) return state.sounds.get(lump);
    let buffer = null;
    const d = heapBytes(module, ptr, len);
    if (len > 8 && d[0] === 3 && d[1] === 0) {
      const rate = d[2] | (d[3] << 8);
      let n = (d[4] | (d[5] << 8) | (d[6] << 16) | (d[7] << 24)) >>> 0;
      n = Math.min(n, len - 8);
      const start = 8 + 16;
      const end = 8 + Math.max(0, n - 16);
      if (rate >= 3000 && end > start) {
        const samples = d.subarray(start, end);
        buffer = state.ctx.createBuffer(1, samples.length, rate);
        const out = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) out[i] = (samples[i] - 128) / 128;
      }
    }
    state.sounds.set(lump, buffer);
    return buffer;
  }

  function applyChan(c, vol, sep) {
    c.gain.gain.value = Math.max(0, Math.min(127, vol)) / 127;
    if (c.pan) c.pan.pan.value = Math.max(-1, Math.min(1, (sep - 128) / 127));
  }

  function stopChan(ch) {
    const c = state.chans[ch];
    if (!c) return;
    state.chans[ch] = null;
    try { c.src.stop(); } catch (e) {}
    try { c.src.disconnect(); } catch (e) {}
  }

  function noteFreq(note) {
    return 440 * Math.pow(2, (note - 69) / 12);
  }

  function parseMus(bytes) {
    if (bytes.length < 16) return null;
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== "MUS\x1a") return null;
    const scoreLen = bytes[4] | (bytes[5] << 8);
    const scoreStart = bytes[6] | (bytes[7] << 8);
    const end = Math.min(bytes.length, scoreStart + scoreLen);
    return { bytes: bytes, scoreStart: scoreStart, end: end };
  }

  function readDelay(bytes, i, end) {
    let delay = 0;
    while (i < end) {
      const b = bytes[i++];
      delay = (delay << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return { delay: delay, i: i };
  }

  const player = {
    song: null,
    looping: false,
    timer: 0,
    voices: new Map(),
    channelVol: new Array(16).fill(100),
    channelPan: new Array(16).fill(64),
    channelBend: new Array(16).fill(0),
    index: 0,
    nextTime: 0,
    playing: false,
  };

  function stopVoices() {
    player.voices.forEach(function (voice) {
      try { voice.osc.stop(); } catch (e) {}
      try { voice.osc.disconnect(); voice.gain.disconnect(); } catch (e) {}
    });
    player.voices.clear();
  }

  function voiceKey(ch, note) {
    return ch + ":" + note;
  }

  function startVoice(ch, note, vel, when) {
    const key = voiceKey(ch, note);
    const existing = player.voices.get(key);
    if (existing) {
      try { existing.osc.stop(when); } catch (e) {}
      player.voices.delete(key);
    }
    const ctx = state.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const percussion = ch === 15;
    osc.type = percussion ? "square" : (ch % 3 === 0 ? "sawtooth" : "triangle");
    const bend = player.channelBend[ch] || 0;
    const freq = noteFreq(note) * Math.pow(2, bend / 12);
    osc.frequency.setValueAtTime(Math.max(20, freq), when);
    const channel = (player.channelVol[ch] || 0) / 127;
    const level = Math.max(0.0001, (vel / 127) * channel * (percussion ? 0.18 : 0.12));
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(level, when + 0.01);
    if (percussion) {
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.12);
    }
    osc.connect(gain);
    if (pan) {
      pan.pan.value = ((player.channelPan[ch] || 64) - 64) / 64;
      gain.connect(pan);
      pan.connect(state.musGain);
    } else {
      gain.connect(state.musGain);
    }
    osc.start(when);
    if (percussion) osc.stop(when + 0.14);
    player.voices.set(key, { osc: osc, gain: gain, note: note, ch: ch });
  }

  function releaseVoice(ch, note, when) {
    const key = voiceKey(ch, note);
    const voice = player.voices.get(key);
    if (!voice) return;
    player.voices.delete(key);
    try {
      voice.gain.gain.cancelScheduledValues(when);
      voice.gain.gain.setTargetAtTime(0.0001, when, 0.03);
      voice.osc.stop(when + 0.12);
    } catch (e) {}
  }

  function applyBend(ch) {
    const bend = player.channelBend[ch] || 0;
    player.voices.forEach(function (voice) {
      if (voice.ch !== ch) return;
      const freq = noteFreq(voice.note) * Math.pow(2, bend / 12);
      try { voice.osc.frequency.setTargetAtTime(Math.max(20, freq), state.ctx.currentTime, 0.01); } catch (e) {}
    });
  }

  function scheduleChunk() {
    if (!player.playing || !player.song || state.paused) return;
    const song = player.song;
    const bytes = song.bytes;
    const horizon = state.ctx.currentTime + 0.18;
    let guard = 0;
    while (player.nextTime < horizon && guard++ < 400) {
      if (player.index >= song.end) {
        if (player.looping) {
          player.index = song.scoreStart;
          stopVoices();
        } else {
          player.playing = false;
          return;
        }
      }
      let i = player.index;
      if (i >= song.end) break;
      const event = bytes[i++];
      const ch = event & 0x0f;
      const type = (event >> 4) & 0x07;
      const last = (event & 0x80) !== 0;
      const when = Math.max(player.nextTime, state.ctx.currentTime + 0.005);

      if (type === 0) {
        const note = bytes[i++] & 0x7f;
        releaseVoice(ch, note, when);
      } else if (type === 1) {
        const nb = bytes[i++];
        const note = nb & 0x7f;
        let vel = 100;
        if (nb & 0x80) vel = bytes[i++] & 0x7f;
        startVoice(ch, note, vel, when);
      } else if (type === 2) {
        const bend = bytes[i++];
        player.channelBend[ch] = ((bend - 128) / 128) * 2;
        applyBend(ch);
      } else if (type === 3) {
        const ctrl = bytes[i++];
        if (ctrl === 10 || ctrl === 11) {
          player.voices.forEach(function (voice, key) {
            if (voice.ch === ch) releaseVoice(ch, voice.note, when);
          });
        }
      } else if (type === 4) {
        const ctrl = bytes[i++];
        const value = bytes[i++];
        if (ctrl === 3) player.channelVol[ch] = value;
        else if (ctrl === 4) player.channelPan[ch] = value;
        else if (ctrl === 0) { /* instrument change: timbre stays simple */ }
      } else if (type === 5) {
        // end of measure
      } else if (type === 6) {
        player.index = song.end;
        if (last) {
          const d = readDelay(bytes, i, song.end);
          i = d.i;
        }
        player.nextTime += 0;
        if (!player.looping) {
          player.playing = false;
          stopVoices();
          return;
        }
        player.index = song.scoreStart;
        stopVoices();
        continue;
      } else if (type === 7) {
        i++;
      }

      let delay = 0;
      if (last) {
        const d = readDelay(bytes, i, song.end + 8);
        delay = d.delay;
        i = d.i;
      }
      player.index = i;
      player.nextTime += delay / 140;
    }
    player.timer = global.setTimeout(scheduleChunk, 40);
  }

  function startSong(handle, looping) {
    ensure();
    const song = state.songs.get(handle);
    stopMusic();
    if (!song) return;
    player.song = song;
    player.looping = !!looping;
    player.index = song.scoreStart;
    player.nextTime = state.ctx.currentTime + 0.05;
    player.playing = true;
    player.channelVol.fill(100);
    player.channelPan.fill(64);
    player.channelBend.fill(0);
    scheduleChunk();
  }

  function stopMusic() {
    player.playing = false;
    if (player.timer) {
      global.clearTimeout(player.timer);
      player.timer = 0;
    }
    stopVoices();
  }

  global.DoomAudio = {
    unlock: ensure,
    attach: function (module) {
      const heapModule = function () { return module.getModule ? module.getModule() : module; };
      module.dgSfxStart = function (lump, ptr, len, ch, vol, sep) {
        ensure();
        const buf = decodeSfx(heapModule(), lump, ptr, len);
        stopChan(ch);
        if (!buf) return -1;
        const src = state.ctx.createBufferSource();
        src.buffer = buf;
        const gain = state.ctx.createGain();
        const pan = state.ctx.createStereoPanner ? state.ctx.createStereoPanner() : null;
        src.connect(gain);
        if (pan) {
          gain.connect(pan);
          pan.connect(state.sfxGain);
        } else {
          gain.connect(state.sfxGain);
        }
        const c = { src: src, gain: gain, pan: pan, playing: true };
        src.onended = function () { c.playing = false; };
        applyChan(c, vol, sep);
        state.chans[ch] = c;
        try { src.start(); } catch (e) { return -1; }
        return ch;
      };
      module.dgSfxParams = function (ch, vol, sep) {
        if (state.chans[ch]) applyChan(state.chans[ch], vol, sep);
      };
      module.dgSfxStop = stopChan;
      module.dgSfxPlaying = function (ch) {
        return state.chans[ch] && state.chans[ch].playing ? 1 : 0;
      };
      module.dgSfxVolume = function () {};
      module.dgMusRegister = function (ptr, len) {
        ensure();
        const copy = new Uint8Array(heapBytes(heapModule(), ptr, len));
        const song = parseMus(copy);
        if (!song) return -1;
        const handle = state.nextSong++;
        state.songs.set(handle, song);
        return handle;
      };
      module.dgMusPlay = function (handle, looping) {
        startSong(handle, looping);
      };
      module.dgMusStop = function () {
        stopMusic();
      };
      module.dgMusPause = function (paused) {
        state.paused = !!paused;
        if (state.paused) {
          if (player.timer) global.clearTimeout(player.timer);
          player.timer = 0;
          stopVoices();
        } else if (player.song && player.playing) {
          player.nextTime = state.ctx.currentTime + 0.05;
          scheduleChunk();
        }
      };
      module.dgMusVolume = function (vol) {
        state.musicVolume = Math.max(0, Math.min(127, vol)) / 127 * 0.55;
        if (state.musGain) state.musGain.gain.value = state.musicVolume;
      };
      module.dgMusPlaying = function () {
        return player.playing ? 1 : 0;
      };
      module.dgMusUnregister = function (handle) {
        state.songs.delete(handle);
      };
    },
  };
})(window);
