#ifndef STATUS_H
#define STATUS_H

#include <stdint.h>
#include <stdbool.h>
#include "display_link.h"

/* Estado para la pantalla y la PC, solo con datos reales: lo que no tiene dato
 * va en 0 y sin su bandera (*_OK, DOA_VALID, DETECTOR_OK); la pantalla muestra "--" */
void status_poll(uint32_t now_ms);
void status_on_frame(uint8_t type, const uint8_t *payload, uint8_t len);
const dl_config_t *status_config(void);

/* Desde otras tareas */
void status_set_power(bool valid, const int16_t ma[3], uint16_t bus_mv);
void status_set_doa(bool valid, int16_t ddeg);
void status_set_vib(uint16_t rms_mg);
void status_set_m7(bool alive);

/* Implementado en main.c */
void link_send(uint8_t type, const void *payload, uint8_t len);

#endif /* STATUS_H */
