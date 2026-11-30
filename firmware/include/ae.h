#ifndef AE_H
#define AE_H

/* Autoencoder: log-mel por trama (1024, salto 512) y red densa sobre 5 tramas (ae_model.h) */
#include <stdint.h>

void ae_init(void);

/* Agrega una trama; error de reconstrucción de las últimas 5, o -1 */
float ae_push(const float *frame);
/* Igual, con los 512 nuevos (un bloque del haz a 16 kHz); arma la ventana de 1024 */
float ae_push_hop(const float *hop);

/* Ciclos de la última llamada: log-mel de la trama y red */
extern uint32_t ae_cyc_mel, ae_cyc_nn;

#endif /* AE_H */
