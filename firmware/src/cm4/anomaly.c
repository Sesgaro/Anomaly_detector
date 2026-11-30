/* Isolation Forest exportado por pc/anomaly/train_if.py (ver anomaly.h). */
#include "anomaly.h"
#include <math.h>

#if __has_include("if_model.h")
#include "if_model.h"

float an_score(const float x[AN_N_FEAT])
{
    float sum = 0.0f;
    for (int t = 0; t < IF_N_TREES; t++) {
        uint32_t i = IF_ROOT[t];
        while (IF_NODES[i].feat >= 0)  /* hijo izquierdo = i + 1 (orden de sklearn) */
            i = x[IF_NODES[i].feat] <= IF_NODES[i].v ? i + 1 : IF_NODES[i].right;
        sum += IF_NODES[i].v;
    }
    return exp2f(-sum * IF_INV_NORM);
}

uint8_t an_level(float score)
{
    static uint8_t warn, alarm;
    warn = score >= IF_THR_WARN ? (uint8_t)(warn < 255 ? warn + 1 : 255) : 0;
    alarm = score >= IF_THR_ALARM ? (uint8_t)(alarm < 255 ? alarm + 1 : 255) : 0;
    return alarm >= AN_PERSIST ? 2 : warn >= AN_PERSIST ? 1 : 0;
}

float an_selftest(void)
{
    float worst = 0.0f;
    for (int k = 0; k < IF_N_TEST; k++)
        worst = fmaxf(worst, fabsf(an_score(IF_TEST_X[k]) - IF_TEST_SCORE[k]));
    return worst;
}

#else /* sin modelo: solo se juntan datos */
float an_score(const float x[AN_N_FEAT]) { (void)x; return -1.0f; }
uint8_t an_level(float score) { (void)score; return 0; }
float an_selftest(void) { return -1.0f; }
#endif
