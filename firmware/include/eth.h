#ifndef ETH_H
#define ETH_H

/* Ethernet del M4 (LAN8742, LwIP sin RTOS). Todo a la difusión: estado (ETH_PORT),
 * detector (AN_PORT), haz (ETH_BEAM_PORT), log de texto (ETH_LOG_PORT) y muestras
 * crudas de los micrófonos (ETH_SCOPE_PORT). Es la única salida de depuración. */
#include "anomaly.h"
#include "display_link.h"
#include <stdbool.h>

#define ETH_IP        "192.168.77.2"   /* 192.168.50.x choca con el WiFi del laboratorio */
#define ETH_NETMASK   "255.255.255.0"
#define ETH_PORT      5005
/* Haz a 16 kHz: {uint32 magia, uint32 nº de bloque, int16[512]} cada 32 ms */
#define ETH_BEAM_PORT  5007
#define ETH_BEAM_MAGIC 0x41594152u   /* "RAYA" */
#define ETH_LOG_PORT   5008          /* texto del log */
/* Muestras crudas (IPC_SCOPE) cada 256 ms en ETH_SCOPE_CHUNKS datagramas:
 * {"MICS", uint32 bloque, uint8 trozo, uint8 trozos, uint8 doa_valid, uint8 0,
 *  float doa, float conf, 64 x 4 uint32} */
#define ETH_SCOPE_PORT   5009
#define ETH_SCOPE_CHUNKS 16

void eth_task(void *arg);
bool eth_link_up(void);
void eth_stats(uint32_t *ok, uint32_t *err, uint32_t *nobuf);
void eth_send_status(const dl_status_t *st);   /* desde cualquier tarea */
void eth_send_window(const an_packet_t *w);
void eth_log(const char *s, unsigned n);       /* desde cualquier tarea; se guarda si no hay enlace */

#endif /* ETH_H */
