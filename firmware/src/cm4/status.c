#include "status.h"
#include "eth.h"
#include "ipc.h"
#include "FreeRTOS.h"
#include "task.h"
#include <string.h>

#define PERIOD_MS 100u
#define VIB_TTL   pdMS_TO_TICKS(3000)   /* sin ventana nueva en 3 s: sin dato */

static dl_thresholds_t thr = {
    .audio_warn_m = 609, .audio_anom_m = 743,   /* percentiles 99 y 99.9 del score normal (pc/model, 2026-12-02, 6 canciones + impresora) */
    .vib_warn_mg = 300, .vib_anom_mg = 700,
    .current_warn_ma = 1500, .current_crit_ma = 2500,
};
static dl_config_t cfg = { .focus_ddeg = 900, .aperture_ddeg = 600 };   /* 90° ± 30° */

static struct {
    bool       current_ok, doa_valid, m7_ok, vib_have;
    int16_t    ma, doa_ddeg;
    uint16_t   vib_mg;
    TickType_t vib_t;
} in;

void status_set_current(bool valid, int16_t ma)
{
    taskENTER_CRITICAL();
    in.current_ok = valid;
    in.ma = ma;
    taskEXIT_CRITICAL();
}

void status_set_doa(bool valid, int16_t ddeg)
{
    taskENTER_CRITICAL();
    in.doa_valid = valid;
    in.doa_ddeg = ddeg;
    taskEXIT_CRITICAL();
}

void status_set_vib(uint16_t rms_mg)
{
    taskENTER_CRITICAL();
    in.vib_mg = rms_mg;
    in.vib_t = xTaskGetTickCount();
    in.vib_have = true;
    taskEXIT_CRITICAL();
}

void status_set_m7(bool alive)
{
    in.m7_ok = alive;
}

const dl_config_t *status_config(void)
{
    return &cfg;
}

static uint8_t level_for(int audio, int vib, int current)
{
    if (current >= thr.current_crit_ma)
        return DL_LEVEL_FALLA;
    if (audio >= thr.audio_anom_m || vib >= thr.vib_anom_mg)
        return DL_LEVEL_ANOMALIA;
    if (audio >= thr.audio_warn_m || vib >= thr.vib_warn_mg || current >= thr.current_warn_ma)
        return DL_LEVEL_ADVERTENCIA;
    return DL_LEVEL_NORMAL;
}

void status_poll(uint32_t now)
{
    static uint32_t last;
    if (now - last < PERIOD_MS)
        return;
    last = now;

    taskENTER_CRITICAL();
    typeof(in) c = in;
    taskEXIT_CRITICAL();
    bool vib_ok = c.vib_have && xTaskGetTickCount() - c.vib_t < VIB_TTL;
    float ae = IPC->ae_score;
    bool audio_ok = c.m7_ok && IPC->magic == IPC_MAGIC && ae >= 0.0f;

    dl_status_t st;
    memset(&st, 0, sizeof(st));
    int audio = audio_ok ? (int)(ae * 1000.0f + 0.5f) : 0;
    int vib = vib_ok ? c.vib_mg : 0;
    int current = c.current_ok ? c.ma : 0;
    st.level = level_for(audio, vib, current);
    if (c.m7_ok)
        st.flags |= DL_FLAG_DETECTOR_OK;
    if (c.m7_ok && c.doa_valid) {
        st.flags |= DL_FLAG_DOA_VALID;
        st.doa_ddeg = (int16_t)(((c.doa_ddeg % 3600) + 3600) % 3600);
    }
    if (audio_ok)
        st.flags |= DL_FLAG_AUDIO_OK;
    if (vib_ok)
        st.flags |= DL_FLAG_VIB_OK;
    if (c.current_ok)
        st.flags |= DL_FLAG_CURRENT_OK;
    if (c.current_ok && current >= thr.current_crit_ma)
        st.flags |= DL_FLAG_OVERCURRENT;
    if (eth_link_up())
        st.flags |= DL_FLAG_ETH_LINK;
    st.audio_score_m = (uint16_t)(audio > 65535 ? 65535 : audio);
    st.vib_rms_mg = (uint16_t)vib;
    st.current_ma[DL_MOTOR_CH] = (int16_t)current;
    st.uptime_ms = now;
    link_send(DL_MSG_STATUS, &st, sizeof(st));
    eth_send_status(&st);
}

void status_on_frame(uint8_t type, const uint8_t *p, uint8_t len)
{
    switch (type) {
    case DL_MSG_REQ_PARAMS:
        link_send(DL_MSG_THRESHOLDS, &thr, sizeof(thr));
        link_send(DL_MSG_CONFIG, &cfg, sizeof(cfg));
        break;
    case DL_MSG_THRESHOLDS:
        if (len == sizeof(thr)) {
            memcpy(&thr, p, sizeof(thr));
            link_send(DL_MSG_THRESHOLDS, &thr, sizeof(thr));   /* confirmación */
        }
        break;
    case DL_MSG_CONFIG:
        if (len == sizeof(cfg)) {
            memcpy(&cfg, p, sizeof(cfg));
            link_send(DL_MSG_CONFIG, &cfg, sizeof(cfg));
        }
        break;
    default:
        break;
    }
}
