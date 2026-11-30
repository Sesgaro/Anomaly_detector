#ifndef FWUPDATE_H
#define FWUPDATE_H

#include <stdint.h>
#include <stdbool.h>

/* Actualización por UART: FW_BEGIN borra la W25Qxx, FW_DATA guarda bloques,
 * FW_END verifica CRC y vectores y copia a 0x08008000. El bootloader no se toca. */

/* Procesa una trama FW_*; responde con FW_ACK por el enlace. */
void fwupdate_handle(uint8_t type, const uint8_t *payload, uint8_t len);

/* Cancela por inactividad y quita los mensajes; llamar en el lazo. */
void fwupdate_poll(void);

/* Calcula el CRC32 del firmware en ejecución (llamar al arrancar). */
void fwupdate_init(void);
uint32_t fwupdate_running_crc(void);

/* true mientras hay una actualización en curso */
bool fwupdate_active(void);

#endif /* FWUPDATE_H */
