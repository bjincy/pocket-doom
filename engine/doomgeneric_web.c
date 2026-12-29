// Browser platform layer for doomgeneric.
// Frames, keys, sound effects, and music are handed to JavaScript.

#include <emscripten.h>
#include <stdlib.h>
#include <string.h>

#include "doomgeneric.h"
#include "doomstat.h"
#include "doomtype.h"
#include "deh_str.h"
#include "i_sound.h"
#include "m_misc.h"
#include "w_wad.h"
#include "z_zone.h"

EM_JS(void, js_draw, (const void *buf), { Module.dgDraw(buf); });
EM_JS(double, js_now, (void), { return Module.dgNow(); });
EM_JS(int, js_sfx_start, (int lump, const void *data, int len, int ch, int vol, int sep), {
    return Module.dgSfxStart(lump, data, len, ch, vol, sep);
});
EM_JS(void, js_sfx_params, (int ch, int vol, int sep), { Module.dgSfxParams(ch, vol, sep); });
EM_JS(void, js_sfx_stop, (int ch), { Module.dgSfxStop(ch); });
EM_JS(int, js_sfx_playing, (int ch), { return Module.dgSfxPlaying(ch); });
EM_JS(void, js_sfx_volume, (int vol), { Module.dgSfxVolume(vol); });

EM_JS(int, js_mus_register, (const void *data, int len), {
    return Module.dgMusRegister(data, len);
});
EM_JS(void, js_mus_play, (int handle, int looping), { Module.dgMusPlay(handle, looping); });
EM_JS(void, js_mus_stop, (void), { Module.dgMusStop(); });
EM_JS(void, js_mus_pause, (int paused), { Module.dgMusPause(paused); });
EM_JS(void, js_mus_volume, (int vol), { Module.dgMusVolume(vol); });
EM_JS(int, js_mus_playing, (void), { return Module.dgMusPlaying(); });
EM_JS(void, js_mus_unregister, (int handle), { Module.dgMusUnregister(handle); });

#define KEYQUEUE_SIZE 128

static unsigned short key_queue[KEYQUEUE_SIZE];
static unsigned int key_write = 0;
static unsigned int key_read = 0;

EMSCRIPTEN_KEEPALIVE void dg_key(int pressed, int key)
{
    unsigned int next = (key_write + 1) % KEYQUEUE_SIZE;
    if (next == key_read) {
        return;
    }
    key_queue[key_write] = (unsigned short)((pressed ? 0x100 : 0) | (key & 0xff));
    key_write = next;
}

EMSCRIPTEN_KEEPALIVE int dg_menu_active(void)
{
    return menuactive ? 1 : 0;
}

void DG_Init(void) {}

void DG_DrawFrame(void)
{
    js_draw(DG_ScreenBuffer);
}

void DG_SleepMs(uint32_t ms)
{
    (void)ms;
}

uint32_t DG_GetTicksMs(void)
{
    return (uint32_t)js_now();
}

void DG_SetWindowTitle(const char *title)
{
    (void)title;
}

int DG_GetKey(int *pressed, unsigned char *key)
{
    unsigned short packed;

    if (key_read == key_write) {
        return 0;
    }

    packed = key_queue[key_read];
    key_read = (key_read + 1) % KEYQUEUE_SIZE;
    *pressed = packed >> 8;
    *key = packed & 0xff;
    return 1;
}

static boolean use_prefix;

static boolean Snd_Init(boolean prefix)
{
    use_prefix = prefix;
    return true;
}

static void Snd_Shutdown(void) {}
static void Snd_Update(void) {}

static void Snd_Cache(sfxinfo_t *sounds, int num_sounds)
{
    (void)sounds;
    (void)num_sounds;
}

static int Snd_GetLump(sfxinfo_t *sfx)
{
    char name[9];

    if (sfx->link != NULL) {
        sfx = sfx->link;
    }

    if (use_prefix) {
        M_snprintf(name, sizeof(name), "ds%s", DEH_String(sfx->name));
    } else {
        M_StringCopy(name, DEH_String(sfx->name), sizeof(name));
    }

    return W_GetNumForName(name);
}

static int Snd_Start(sfxinfo_t *sfx, int ch, int vol, int sep)
{
    int lump = sfx->lumpnum;
    void *data;

    if (lump < 0) {
        return -1;
    }

    data = W_CacheLumpNum(lump, PU_STATIC);
    return js_sfx_start(lump, data, W_LumpLength(lump), ch, vol, sep);
}

static void Snd_Params(int ch, int vol, int sep)
{
    js_sfx_params(ch, vol, sep);
}

static void Snd_Stop(int ch)
{
    js_sfx_stop(ch);
}

static boolean Snd_Playing(int ch)
{
    return js_sfx_playing(ch) ? true : false;
}

static snddevice_t web_devices[] = {
    SNDDEVICE_SB, SNDDEVICE_PAS, SNDDEVICE_GUS, SNDDEVICE_WAVEBLASTER,
    SNDDEVICE_SOUNDCANVAS, SNDDEVICE_AWE32
};

sound_module_t DG_sound_module = {
    web_devices, arrlen(web_devices), Snd_Init, Snd_Shutdown, Snd_GetLump, Snd_Update,
    Snd_Params, Snd_Start, Snd_Stop, Snd_Playing, Snd_Cache,
};

int use_libsamplerate = 0;
float libsamplerate_scale = 0.65f;

static boolean Mus_Init(void)
{
    return true;
}

static void Mus_Shutdown(void) {}

static void Mus_SetVolume(int volume)
{
    js_mus_volume(volume);
}

static void Mus_Pause(void)
{
    js_mus_pause(1);
}

static void Mus_Resume(void)
{
    js_mus_pause(0);
}

static void *Mus_Register(void *data, int len)
{
    int handle = js_mus_register(data, len);
    if (handle < 0) {
        return NULL;
    }
    return (void *)(intptr_t)(handle + 1);
}

static void Mus_Unregister(void *handle)
{
    if (handle != NULL) {
        js_mus_unregister((int)(intptr_t)handle - 1);
    }
}

static void Mus_Play(void *handle, boolean looping)
{
    if (handle != NULL) {
        js_mus_play((int)(intptr_t)handle - 1, looping ? 1 : 0);
    }
}

static void Mus_Stop(void)
{
    js_mus_stop();
}

static boolean Mus_Playing(void)
{
    return js_mus_playing() ? true : false;
}

static void Mus_Poll(void) {}

static snddevice_t music_devices[] = {
    SNDDEVICE_SB, SNDDEVICE_PAS, SNDDEVICE_GUS, SNDDEVICE_WAVEBLASTER,
    SNDDEVICE_SOUNDCANVAS, SNDDEVICE_GENMIDI, SNDDEVICE_AWE32
};

music_module_t DG_music_module = {
    music_devices, arrlen(music_devices),
    Mus_Init, Mus_Shutdown, Mus_SetVolume, Mus_Pause, Mus_Resume,
    Mus_Register, Mus_Unregister, Mus_Play, Mus_Stop, Mus_Playing, Mus_Poll,
};

int main(int argc, char **argv)
{
    doomgeneric_Create(argc, argv);
    return 0;
}
